// MUGEN CITY — full-screen map (panel 'map', opened by G.minimap.open / the M key / radar tap).
// North-up, pinch-zoom + pan (touch), wheel zoom + drag (mouse), POI icons with category filter
// chips and a legend, district labels, GPS route, blips, player arrow, tap = set / remove the
// waypoint, POI card with "go here" and (safehouses) fast travel → emits `fasttravel:request`.

import { G } from '../core/game.js';
import { ui, el, icon, esc, injectCSS, onTap, iconButton } from './theme.js';
import { POI_CATEGORIES, POI_TYPES, poiStyle, poiFound, blipCategory } from './poi.js';
import { store, blipApi, blipPos, focusPos, mapExtent, finishMapImage, drawRoads, drawLots, drawRoute, drawBadge, drawArrow } from './mapcore.js';

const CSS = `
.mg-mapview{background:#070b14;touch-action:none;overflow:hidden}
.mg-mv-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab}
.mg-mv-canvas:active{cursor:grabbing}
.mg-mv-top{position:absolute;left:0;right:0;top:0;padding:calc(var(--sat,0px) + 10px) calc(var(--sar,0px) + 12px) 10px calc(var(--sal,0px) + 12px);
  background:linear-gradient(180deg,rgba(5,7,14,.86) 0%,rgba(5,7,14,.6) 70%,rgba(5,7,14,0));pointer-events:none}
.mg-mv-bar{display:flex;align-items:center;gap:10px;pointer-events:auto}
.mg-mv-title{flex:1;min-width:0}
.mg-mv-title b{display:block;font-size:19px;font-weight:900;letter-spacing:.06em;line-height:1.15}
.mg-mv-title span{display:block;font-size:12px;color:var(--mg-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-mv-chips{display:flex;gap:7px;overflow-x:auto;margin:10px -12px 0;padding:2px 12px 4px;pointer-events:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.mg-mv-chips::-webkit-scrollbar{display:none}
.mg-mv-chips.fr{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 44px),transparent)}
.mg-mv-chips.fl{-webkit-mask-image:linear-gradient(90deg,transparent,#000 36px);mask-image:linear-gradient(90deg,transparent,#000 36px)}
.mg-mv-chips.fl.fr{-webkit-mask-image:linear-gradient(90deg,transparent,#000 36px,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(90deg,transparent,#000 36px,#000 calc(100% - 44px),transparent)}
.mg-mv-chip{flex:none;display:inline-flex;align-items:center;gap:6px;height:44px;padding:0 13px;border-radius:22px;background:rgba(14,17,30,.72);
  border:1px solid var(--mg-line);font-weight:800;font-size:13px;color:var(--mg-text);white-space:nowrap;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  transition:background .15s,border-color .15s,transform .1s}
.mg-mv-chip:active{transform:scale(.95)}
.mg-mv-chip .dot{width:8px;height:8px;border-radius:50%;background:currentColor}
.mg-mv-chip i{font-style:normal;font:700 11px var(--mg-num);color:var(--mg-dim)}
.mg-mv-chip.on{background:rgba(45,226,230,.16);border-color:rgba(45,226,230,.75);box-shadow:0 0 14px rgba(45,226,230,.25)}
.mg-mv-side{position:absolute;right:calc(var(--sar,0px) + 12px);bottom:calc(var(--sab,0px) + 150px);display:flex;flex-direction:column;gap:10px;pointer-events:auto;transition:bottom .2s}
.mg-mapview.card-open .mg-mv-side{bottom:calc(var(--sab,0px) + 196px)}
.mg-mv-side .mg-icon-btn{width:46px;height:46px;border-radius:14px;background:rgba(14,17,30,.78);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.mg-mv-scale{position:absolute;left:calc(var(--sal,0px) + 14px);bottom:calc(var(--sab,0px) + 150px);font:700 11px var(--mg-num);color:var(--mg-dim);pointer-events:none;transition:bottom .2s}
.mg-mapview.card-open .mg-mv-scale{bottom:calc(var(--sab,0px) + 196px)}
.mg-mv-scale i{display:block;height:6px;border:2px solid rgba(255,255,255,.7);border-top:0;margin-top:3px}
.mg-mv-hint{position:absolute;left:50%;bottom:calc(var(--sab,0px) + 96px);transform:translateX(-50%);padding:8px 14px;border-radius:18px;background:rgba(10,12,22,.78);
  border:1px solid var(--mg-line);font-size:12.5px;font-weight:700;color:var(--mg-dim);white-space:nowrap;pointer-events:none;transition:opacity .3s}
.mg-mapview.card-open .mg-mv-hint{opacity:0}
.mg-mv-foot{position:absolute;left:0;right:0;bottom:0;padding:10px calc(var(--sar,0px) + 12px) calc(var(--sab,0px) + 12px) calc(var(--sal,0px) + 12px);
  display:flex;gap:10px;pointer-events:none;background:linear-gradient(0deg,rgba(5,7,14,.82),rgba(5,7,14,0))}
.mg-mv-foot>*{pointer-events:auto}
.mg-mv-legend-btn{flex:none}
.mg-mv-wp{flex:1}
.mg-mv-card{position:absolute;left:calc(var(--sal,0px) + 10px);right:calc(var(--sar,0px) + 10px);bottom:calc(var(--sab,0px) + 10px);padding:14px;border-radius:20px;
  background:linear-gradient(180deg,rgba(24,28,46,.94),rgba(12,14,26,.96));border:1px solid var(--mg-line-hi);box-shadow:0 18px 50px rgba(0,0,0,.6);
  pointer-events:auto;animation:mg-slide-up .2s ease-out}
.mg-mv-card.mg-hidden{display:none}
.mg-mv-ch{display:flex;align-items:center;gap:12px}
.mg-mv-ci{flex:none;width:46px;height:46px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:2px solid currentColor;background:rgba(0,0,0,.35)}
.mg-mv-ct{flex:1;min-width:0}
.mg-mv-ct b{display:block;font-size:17px;font-weight:900;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-mv-ct span{display:block;font-size:12.5px;color:var(--mg-dim);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-mv-ca{display:flex;gap:8px;margin-top:12px}
.mg-mv-ca .mg-btn{flex:1;min-height:46px;font-size:14px;padding:0 10px;white-space:nowrap;min-width:0}
.mg-mv-legend{position:absolute;left:calc(var(--sal,0px) + 10px);right:calc(var(--sar,0px) + 10px);bottom:calc(var(--sab,0px) + 10px);max-height:62%;overflow-y:auto;
  padding:6px 14px 14px;border-radius:20px;background:linear-gradient(180deg,rgba(24,28,46,.96),rgba(12,14,26,.97));border:1px solid var(--mg-line-hi);
  box-shadow:0 18px 50px rgba(0,0,0,.6);pointer-events:auto;animation:mg-slide-up .2s ease-out;overscroll-behavior:contain}
.mg-mv-legend.mg-hidden{display:none}
.mg-mv-lh{display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;padding:8px 0;background:rgba(20,24,40,.98);z-index:1}
.mg-mv-lh b{font-size:16px;font-weight:900}
/* close X: 44 px target in the 36 px footprint */
.mg-mv-lh .mg-icon-btn.sm,.mg-mv-ch .mg-icon-btn.sm{width:44px;height:44px;margin:-4px}
.mg-mv-lg{font-size:11.5px;font-weight:800;color:var(--mg-dim);letter-spacing:.08em;margin:10px 0 6px}
.mg-mv-li{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px}
.mg-mv-lr{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;min-width:0}
.mg-mv-lr em{flex:none;width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1.5px solid currentColor;background:rgba(0,0,0,.35)}
.mg-mv-lr span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--mg-text)}
`;

// zoom (css px per meter) limits
const ZMAX = 3.2;
const LEVELS = [0, 0.32, 1.6]; // setZoom presets: island / district / street (0 → fit)

const V = {
  open: false,
  root: null,
  canvas: null,
  ctx: null,
  w: 0, // css px
  h: 0,
  dpr: 1,
  cx: 0,
  cz: 0,
  zoom: 0.2,
  zmin: 0.05,
  // animation targets
  tcx: 0,
  tcz: 0,
  tzoom: 0.2,
  anim: false,
  dirty: true,
  timer: 0,
  filter: 'all',
  blipKinds: [], // kinds of the blips drawn last frame (tests)
  poiTypes: [], // types of the POIs drawn last frame (tests)
  selected: null, // {kind:'poi'|'blip'|'waypoint', ref}
  pointers: new Map(),
  gesture: null,
  nodes: null,
  placed: [], // screen boxes of drawn icons (declutter + hit test)
  placedN: 0,
  follow: false,
  rect: null,
  lastZoom: 0,
};

const P = { x: 0, y: 0, z: 0 };
const B = { x: 0, y: 0, z: 0 };

function clampZoom(z) {
  return Math.max(V.zmin, Math.min(ZMAX, z));
}

/** zoom that fits the island into the viewport */
function fitZoom() {
  const w = G.world;
  const b = w && w.islandBox;
  if (b && Number.isFinite(b.x1 - b.x0) && b.x1 > b.x0 && b.z1 > b.z0) return Math.max(0.005, Math.min(V.w / ((b.x1 - b.x0) * 1.06), (V.h * 0.72) / ((b.z1 - b.z0) * 1.06)));
  const r = w && Number.isFinite(w.islandRadius) ? w.islandRadius * 1.08 : 700;
  return Math.max(0.005, Math.min(V.w, V.h * 0.8) / (2 * r));
}

/** centre of the main island (world box), else the origin */
function islandCentre(out) {
  const b = G.world && G.world.islandBox;
  out.x = b && Number.isFinite(b.x0 + b.x1) ? (b.x0 + b.x1) / 2 : 0;
  out.z = b && Number.isFinite(b.z0 + b.z1) ? (b.z0 + b.z1) / 2 + (b.z1 - b.z0) * 0.04 : 0;
  return out;
}

function measure() {
  if (!V.canvas) return;
  const r = V.root.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  const dpr = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1));
  if (w === V.w && h === V.h && dpr === V.dpr) return;
  V.w = w;
  V.h = h;
  V.dpr = dpr;
  V.canvas.width = Math.round(w * dpr);
  V.canvas.height = Math.round(h * dpr);
  V.zmin = fitZoom() * 0.85;
  V.zoom = clampZoom(V.zoom);
  V.tzoom = clampZoom(V.tzoom);
  V.dirty = true;
}

/** screen (css px) → world */
function toWorldX(sx) {
  return V.cx + (sx - V.w / 2) / V.zoom;
}
function toWorldZ(sy) {
  return V.cz + (sy - V.h / 2) / V.zoom;
}
/** world → screen (css px) */
function sxOf(x) {
  return V.w / 2 + (x - V.cx) * V.zoom;
}
function syOf(z) {
  return V.h / 2 + (z - V.cz) * V.zoom;
}

function zoomAt(sx, sy, factor, animate) {
  const wx = toWorldX(sx);
  const wz = toWorldZ(sy);
  const nz = clampZoom((animate ? V.tzoom : V.zoom) * factor);
  // keep (wx, wz) under (sx, sy)
  const ncx = wx - (sx - V.w / 2) / nz;
  const ncz = wz - (sy - V.h / 2) / nz;
  if (animate) {
    V.tzoom = nz;
    V.tcx = ncx;
    V.tcz = ncz;
    V.anim = true;
  } else {
    V.zoom = V.tzoom = nz;
    V.cx = V.tcx = ncx;
    V.cz = V.tcz = ncz;
  }
  V.follow = false;
  V.dirty = true;
}

function flyTo(x, z, zoom) {
  V.tcx = x;
  V.tcz = z;
  if (zoom) V.tzoom = clampZoom(zoom);
  V.anim = true;
  V.dirty = true;
}

// ------------------------------------------------------------------------------------------------
// drawing
// ------------------------------------------------------------------------------------------------

function placeBox(x, y, r, kind, ref) {
  let b = V.placed[V.placedN];
  if (!b) b = V.placed[V.placedN] = { x: 0, y: 0, r: 0, kind: '', ref: null, n: 1, s: 0, sel: false };
  b.x = x;
  b.y = y;
  b.r = r;
  b.kind = kind;
  b.ref = ref;
  b.n = 1;
  b.s = r * 2;
  b.sel = false;
  V.placedN++;
}

/** true when a POI passes the category filter and the zoom declutter */
function poiVisible(q, st) {
  if (V.filter === 'all') {
    // the default view hides the very numerous minor types (parking, bus stops, treasure)
    if (!st.map) return false;
    const z = V.zoom;
    if (st.prio <= 0) return z > 0.9;
    if (st.prio === 1) return z > 0.45;
    if (st.prio === 2) return z > 0.2;
    return true;
  }
  // a category chip shows the whole category (clusters keep it readable)
  if (st.cat !== V.filter) return false;
  if (st.radar === 2) return V.zoom > 0.9 && !poiFound(q);
  return true;
}

/** true when a blip passes the category filter (kind → category; GPS targets always show) */
function blipVisible(bl) {
  if (V.filter === 'all' || bl.route) return true;
  return blipCategory(bl.kind) === V.filter;
}

const labelBoxes = [];
let labelN = 0;
/** label declutter: true when the box overlaps an earlier label of this frame */
function labelHit(x, y, hw, hh) {
  for (let i = 0; i < labelN; i++) {
    const b = labelBoxes[i];
    if (Math.abs(b.x - x) < b.hw + hw && Math.abs(b.y - y) < b.hh + hh) return true;
  }
  let b = labelBoxes[labelN];
  if (!b) b = labelBoxes[labelN] = { x: 0, y: 0, hw: 0, hh: 0 };
  b.x = x;
  b.y = y;
  b.hw = hw;
  b.hh = hh;
  labelN++;
  return false;
}

function drawPin(ctx, x, y, s, color) {
  // teardrop pin, tip at (x, y)
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - s * 0.15, y - s * 0.35, x - s * 0.62, y - s * 0.62, x - s * 0.62, y - s * 1.08);
  ctx.arc(x, y - s * 1.08, s * 0.62, Math.PI, 0);
  ctx.bezierCurveTo(x + s * 0.62, y - s * 0.62, x + s * 0.15, y - s * 0.35, x, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.1);
  ctx.strokeStyle = 'rgba(6,8,16,.85)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y - s * 1.08, s * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
}

// ------------------------------------------------------------------------------------------------
// street-zoom underlay: crisp base-terrain tiles rendered by the world map (mapImage.mgTile),
// cached (LRU) and generated progressively inside a per-tick time budget; the blurry 8 m / px
// raster stays underneath as the fallback and fades out above zoom 0.3.
// ------------------------------------------------------------------------------------------------

const TILE_N = 128; // px per tile edge
const TILE_MAX = 72; // cached tiles (64 KB each)
const tiles = new Map(); // key → tile
const tileFree = []; // recycled canvases
let tileFrame = 0;
let tileJob = null; // {t, it}
let tileImg = null; // shared ImageData
const tileStats = { ready: 0, pending: 0, built: 0, wanted: 0 };

function tileMetres(lvl) {
  return lvl ? 256 : 512;
}

function tileFor(lvl, i, j) {
  const key = lvl * 1e6 + (i + 500) * 1000 + (j + 500);
  let t = tiles.get(key);
  if (!t) {
    const m = tileMetres(lvl);
    t = { key, lvl, x0: i * m, z0: j * m, m, canvas: null, ready: false, used: 0, failed: 0 };
    tiles.set(key, t);
  }
  t.used = tileFrame;
  return t;
}

/** draws the tiles over the view (world transform active); returns the count still missing */
function drawTiles(ctx, vx0, vz0, vx1, vz1, alpha) {
  const img = G.world && G.world.mapImage;
  if (!img || typeof img.mgTile !== 'function') return 0;
  tileFrame++;
  const lvl = V.zoom > 1.0 ? 1 : 0;
  const m = tileMetres(lvl);
  const i0 = Math.floor(vx0 / m);
  const i1 = Math.floor(vx1 / m);
  const j0 = Math.floor(vz0 / m);
  const j1 = Math.floor(vz1 / m);
  let missing = 0;
  let wanted = 0;
  ctx.globalAlpha = alpha;
  const eps = m * 0.003;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const t = tileFor(lvl, i, j);
      wanted++;
      if (t.ready) {
        ctx.drawImage(t.canvas, t.x0 - eps, t.z0 - eps, m + eps * 2, m + eps * 2);
        continue;
      }
      missing++;
      if (lvl === 1) {
        // coarse parent while the fine tile builds
        const pt = tiles.get(0 * 1e6 + (Math.floor(i / 2) + 500) * 1000 + (Math.floor(j / 2) + 500));
        if (pt && pt.ready) {
          pt.used = tileFrame;
          ctx.drawImage(pt.canvas, (i & 1) * TILE_N * 0.5, (j & 1) * TILE_N * 0.5, TILE_N * 0.5, TILE_N * 0.5, t.x0 - eps, t.z0 - eps, m + eps * 2, m + eps * 2);
        }
      }
    }
  }
  ctx.globalAlpha = 1;
  tileStats.wanted = wanted;
  tileStats.pending = missing;
  return missing;
}

function evictTiles() {
  if (tiles.size <= TILE_MAX) return;
  // drop the least recently used tiles that are not on screen
  let n = tiles.size - TILE_MAX;
  while (n-- > 0) {
    let worst = null;
    for (const t of tiles.values()) if (t.used !== tileFrame && (!worst || t.used < worst.used)) worst = t;
    if (!worst) break;
    if (worst.canvas) tileFree.push(worst.canvas);
    if (tileJob && tileJob.t === worst) tileJob = null;
    tiles.delete(worst.key);
  }
}

/** builds missing on-screen tiles for up to `budgetMs`; returns true when a tile completed */
function pumpTiles(budgetMs) {
  const img = G.world && G.world.mapImage;
  if (!img || typeof img.mgTile !== 'function' || V.zoom <= 0.3) return false;
  const t0 = performance.now();
  let done = false;
  while (performance.now() - t0 < budgetMs) {
    if (!tileJob) {
      let pick = null;
      let best = Infinity;
      for (const t of tiles.values()) {
        if (t.ready || t.used !== tileFrame || t.failed > 2) continue;
        const d = Math.abs(t.x0 + t.m / 2 - V.cx) + Math.abs(t.z0 + t.m / 2 - V.cz) + (t.lvl === 0 ? 0 : 1);
        if (d < best) {
          best = d;
          pick = t;
        }
      }
      if (!pick) break;
      if (!tileImg) {
        try {
          tileImg = new ImageData(TILE_N, TILE_N);
        } catch (_) {
          return false;
        }
      }
      let it = null;
      try {
        it = img.mgTile(pick.x0, pick.z0, pick.m, TILE_N, tileImg.data);
      } catch (_) {
        it = null;
      }
      if (!it || typeof it.next !== 'function') {
        pick.failed = 9;
        continue;
      }
      tileJob = { t: pick, it };
    }
    let r = null;
    try {
      r = tileJob.it.next();
    } catch (_) {
      tileJob.t.failed = 9;
      tileJob = null;
      continue;
    }
    if (!r.done) continue;
    const t = tileJob.t;
    tileJob = null;
    if (r.value !== true) {
      t.failed++;
      continue;
    }
    const cv = tileFree.pop() || document.createElement('canvas');
    cv.width = cv.height = TILE_N;
    cv.getContext('2d').putImageData(tileImg, 0, 0);
    t.canvas = cv;
    t.ready = true;
    tileStats.built++;
    done = true;
  }
  if (done) {
    evictTiles();
    V.dirty = true;
  }
  return done;
}

// ------------------------------------------------------------------------------------------------
// place names (vector only — nothing is baked into the map image)
// ------------------------------------------------------------------------------------------------

const FONT = '"Hiragino Sans","Noto Sans JP","Yu Gothic",system-ui,sans-serif';
let cityAt = null; // {x, z} centroid of the city districts

function cityCentre() {
  if (cityAt) return cityAt;
  const ds = G.world && G.world.districts;
  let sx = 0;
  let sz = 0;
  let sw = 0;
  if (ds) {
    for (const d of ds) {
      if (d.kind !== 'city' || !d.center) continue;
      const w = Math.max(1, d.area || 1);
      sx += d.center.x * w;
      sz += d.center.z * w;
      sw += w;
    }
  }
  cityAt = sw > 0 ? { x: sx / sw, z: sz / sw } : { x: 350, z: 1000 };
  return cityAt;
}

/** true when the label box (centre x, y, half extents) covers a drawn icon */
function boxOnIcon(x, y, hw, hh) {
  let n = 0;
  for (let i = 0; i < V.placedN; i++) {
    const b = V.placed[i];
    if (Math.abs(b.x - x) < hw + b.r * 0.8 && Math.abs(b.y - y) < hh + b.r * 0.8) n++;
  }
  return n;
}

// label nudges (css px) tried in order; the first clear one wins, else the least covered
const LABEL_NUDGE = [0, 0, 0, -22, 0, 22, 0, -40, 0, 40, -70, 0, 70, 0, 0, -62, 0, 62, -70, -30, 70, -30, -70, 30, 70, 30];
function placeLabel(ctx, text, wx, wz, dy, size, weight, color, force) {
  let x = sxOf(wx);
  let y = syOf(wz) + dy;
  if (x < -80 || x > V.w + 80 || y < -30 || y > V.h + 30) return false;
  ctx.font = weight + ' ' + size + 'px ' + FONT;
  const tw = ctx.measureText(text).width / 2 + 5;
  const th = size * 0.65;
  let best = 0;
  let bestN = 1e9;
  for (let i = 0; i < LABEL_NUDGE.length; i += 2) {
    const n = boxOnIcon(x + LABEL_NUDGE[i], y + LABEL_NUDGE[i + 1], tw, th);
    if (n < bestN) {
      bestN = n;
      best = i;
      if (!n) break;
    }
  }
  x += LABEL_NUDGE[best];
  y += LABEL_NUDGE[best + 1];
  if (labelHit(x, y, tw, th) && !force) return false;
  ctx.lineWidth = Math.max(3, size * 0.24);
  ctx.strokeStyle = 'rgba(5,7,14,.82)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  return true;
}

function drawPlaceLabels(ctx) {
  const w = G.world;
  const ds = w && w.districts;
  const z = V.zoom;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // the city as a whole (island scale)
  if (z < 0.16) {
    const c = cityCentre();
    placeLabel(ctx, 'ムゲンシティ', c.x, c.z, 0, Math.round(Math.max(15, Math.min(19, 13 + z * 60))), 900, '#2DE2E6');
  }
  if (ds) {
    // towns (always), city districts (district scale), nature regions / islands (island scale)
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < ds.length; i++) {
        const d = ds[i];
        const c = d.center;
        if (!c || !Number.isFinite(c.x) || (c.x === 0 && c.z === 0) || !d.name) continue;
        if (pass === 0) {
          if (d.kind !== 'town' || z > 1.4) continue;
          placeLabel(ctx, d.name, c.x, c.z, -24, z < 0.16 ? 12 : 14, 800, '#FFD23F');
        } else if (pass === 1) {
          if (d.kind !== 'city' || z < 0.14 || z > 1.1 || !(d.radius < 1500)) continue;
          placeLabel(ctx, d.name, c.x, c.z, -28, Math.round(Math.max(12, Math.min(20, 11 + z * 20))), 900, 'rgba(236,240,255,.92)');
        } else {
          if (d.kind === 'city' || d.kind === 'town' || z > 0.3) continue;
          placeLabel(ctx, d.name, c.x, c.z, 0, d.kind === 'island' ? 11 : 12, 700, d.kind === 'island' ? 'rgba(210,240,255,.85)' : 'rgba(226,232,214,.72)');
        }
      }
    }
  }
  // the peak and the lake
  if (z < 0.7) {
    const pk = w && w.sites && w.sites.peak;
    if (pk && Number.isFinite(pk.x)) {
      const x = sxOf(pk.x);
      const y = syOf(pk.z);
      if (x > -40 && x < V.w + 40 && y > -40 && y < V.h + 40) {
        ctx.beginPath();
        ctx.moveTo(x, y - 7);
        ctx.lineTo(x + 6.5, y + 4.5);
        ctx.lineTo(x - 6.5, y + 4.5);
        ctx.closePath();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(5,7,14,.85)';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        const hgt = w.stats && Number.isFinite(w.stats.peak) ? Math.round(w.stats.peak) : 0;
        placeLabel(ctx, (pk.name || '無限岳') + (hgt ? ' ' + hgt + 'm' : ''), pk.x, pk.z, 16, 12, 800, '#ffffff', true);
      }
    }
    const wb = w && w.waterBodies;
    if (wb) {
      for (let i = 0; i < wb.length; i++) {
        const b = wb[i];
        if (b.type !== 'lake' || !b.name || !Number.isFinite(b.x)) continue;
        placeLabel(ctx, b.name, b.x, b.z, 0, 12, 700, 'rgba(214,240,255,.95)');
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------
// drawing
// ------------------------------------------------------------------------------------------------

/** index of the first placed box overlapping (x, y, r), else -1 */
function overlapIndex(x, y, r) {
  for (let i = 0; i < V.placedN; i++) {
    const b = V.placed[i];
    const dx = b.x - x;
    const dy = b.y - y;
    const rr = b.r + r;
    if (dx * dx + dy * dy < rr * rr * 0.8) return i;
  }
  return -1;
}

function draw() {
  const ctx = V.ctx;
  if (!ctx || !V.w) return;
  V.dirty = false;
  const dpr = V.dpr;
  const W = V.canvas.width;
  const H = V.canvas.height;
  const k = V.zoom * dpr; // device px per meter
  const now = G.time ? G.time.now : 0;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0a1420';
  ctx.fillRect(0, 0, W, H);
  const vx0 = toWorldX(0) - 20;
  const vx1 = toWorldX(V.w) + 20;
  const vz0 = toWorldZ(0) - 20;
  const vz1 = toWorldZ(V.h) + 20;
  ctx.setTransform(k, 0, 0, k, W / 2 - k * V.cx, H / 2 - k * V.cz);
  let ext = mapExtent();
  if (ext.pending) {
    // (the background build of the map image has not finished: the open map completes it)
    finishMapImage();
    ext = mapExtent();
  }
  if (ext.image) {
    ctx.imageSmoothingEnabled = true;
    const img = ext.image;
    const sx = img.width / (ext.x1 - ext.x0);
    const sz = img.height / (ext.z1 - ext.z0);
    const u0 = Math.max(0, Math.floor((vx0 - ext.x0) * sx));
    const v0 = Math.max(0, Math.floor((vz0 - ext.z0) * sz));
    const u1 = Math.min(img.width, Math.ceil((vx1 - ext.x0) * sx));
    const v1 = Math.min(img.height, Math.ceil((vz1 - ext.z0) * sz));
    if (u1 > u0 && v1 > v0) ctx.drawImage(img, u0, v0, u1 - u0, v1 - v0, ext.x0 + u0 / sx, ext.z0 + v0 / sz, (u1 - u0) / sx, (v1 - v0) / sz);
    // crisp terrain tiles fade in above zoom 0.3
    const ta = V.zoom <= 0.3 ? 0 : Math.min(1, (V.zoom - 0.3) / 0.12);
    if (ta > 0) drawTiles(ctx, vx0, vz0, vx1, vz1, ta);
    else tileStats.pending = tileStats.wanted = 0;
    ctx.fillStyle = ta > 0 ? 'rgba(8,12,24,' + (0.3 + 0.14 * ta).toFixed(3) + ')' : 'rgba(8,12,24,.3)';
    ctx.fillRect(vx0, vz0, vx1 - vx0, vz1 - vz0);
  }
  const mPerPx = 1 / k;
  if (V.zoom > 0.3) drawLots(ctx, vx0, vz0, vx1, vz1, mPerPx);
  drawRoads(ctx, vx0, vz0, vx1, vz1, mPerPx, { minPx: V.zoom > 0.6 ? 1.4 : 1 });

  // search area
  const sa = store.search;
  if (sa) {
    ctx.beginPath();
    ctx.arc(sa.x, sa.z, sa.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,61,113,.16)';
    ctx.fill();
    ctx.lineWidth = mPerPx * 2 * dpr;
    ctx.strokeStyle = 'rgba(255,61,113,.7)';
    ctx.stroke();
  }
  focusPos(P);
  drawRoute(ctx, mPerPx, 4.5 * dpr, P);
  if (store.route.n < 2 && store.route.targetId) {
    // no road route: dashed straight line
    ctx.setLineDash([6 * mPerPx * dpr, 6 * mPerPx * dpr]);
    ctx.beginPath();
    ctx.moveTo(P.x, P.z);
    ctx.lineTo(store.route.tx, store.route.tz);
    ctx.lineWidth = 3 * mPerPx * dpr;
    ctx.strokeStyle = store.route.color;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // ---- screen space (css px scaled by dpr) ----
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  V.placedN = 0;
  labelN = 0;
  // player arrow (placed first so icons avoid it)
  const pl = G.player;
  let yaw = 0;
  if (pl) yaw = pl.vehicle && Number.isFinite(pl.vehicle.yaw) ? pl.vehicle.yaw : Number.isFinite(pl.yaw) ? pl.yaw : 0;
  const px = sxOf(P.x);
  const py = syOf(P.z);
  placeBox(px, py, 13, 'player', null);
  // waypoint
  const wp = store.waypoint;
  if (wp) placeBox(sxOf(wp.x), syOf(wp.z) - 16, 14, 'waypoint', wp);
  // blips (filtered by kind)
  V.blipKinds.length = 0;
  for (const bl of store.blips.values()) {
    if (bl.radarOnly || !blipVisible(bl) || !blipPos(bl, B)) continue;
    let x = sxOf(B.x);
    let y = syOf(B.z);
    const s = bl.big ? 26 : 22;
    if (x < -s || x > V.w + s || y < -s || y > V.h + s) {
      if (!bl.edge) continue;
      x = Math.max(s, Math.min(V.w - s, x));
      y = Math.max(110, Math.min(V.h - 150, y));
    }
    let a = 1;
    if (bl.blink) a = 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(now * 7));
    ctx.globalAlpha = a;
    if (bl.icon) drawBadge(ctx, x, y, s, bl.icon, bl.color, null);
    else {
      ctx.beginPath();
      ctx.arc(x, y, s * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = bl.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    placeBox(x, y, s / 2, 'blip', bl);
    V.blipKinds.push(bl.kind || '');
  }
  // POIs: place by priority; a POI landing on another POI joins it as a cluster (+n badge, tap =
  // zoom in), one landing on the player / a blip / the waypoint is dropped
  const firstPoi = V.placedN;
  V.poiTypes.length = 0;
  const pois = G.world && G.world.pois;
  let shown = 0;
  if (pois) {
    const s0 = V.zoom > 0.9 ? 24 : 21;
    for (let pass = 5; pass >= 0; pass--) {
      for (let i = 0; i < pois.length; i++) {
        const q = pois[i];
        const st = poiStyle(q.type);
        if (st.prio !== pass && !(pass === 0 && st.prio < 0)) continue;
        if (!poiVisible(q, st)) continue;
        const x = sxOf(q.x);
        const y = syOf(q.z);
        if (x < -20 || x > V.w + 20 || y < -20 || y > V.h + 20) continue;
        const sel = V.selected && V.selected.ref === q;
        const s = sel ? 30 : s0;
        if (!sel) {
          const hit = overlapIndex(x, y, s / 2);
          if (hit >= 0) {
            const b = V.placed[hit];
            if (b.kind === 'poi' || b.kind === 'cluster') {
              b.kind = 'cluster';
              b.n++;
            }
            continue;
          }
        }
        placeBox(x, y, s / 2, 'poi', q);
        V.poiTypes.push(q.type);
        const b = V.placed[V.placedN - 1];
        b.n = 1;
        b.s = s;
        b.sel = !!sel;
      }
    }
    // draw the placed POIs / clusters
    for (let i = firstPoi; i < V.placedN; i++) {
      const b = V.placed[i];
      const q = b.ref;
      const st = poiStyle(q.type);
      const x = b.x;
      const y = b.y;
      const s = b.s;
      shown += b.n;
      if (b.sel) {
        ctx.beginPath();
        ctx.arc(x, y, s * 0.82, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(45,226,230,.22)';
        ctx.fill();
      }
      if (b.kind === 'cluster') {
        // stacked look: a second ring behind
        ctx.beginPath();
        ctx.arc(x + 3, y - 3, s / 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10,12,22,.85)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = st.color;
        ctx.globalAlpha = 0.55;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      drawBadge(ctx, x, y, s, st.icon, st.color, null);
      if (b.kind === 'cluster') {
        const t = b.n > 99 ? '99+' : String(b.n);
        ctx.font = '800 10px ' + FONT;
        const tw = Math.max(15, ctx.measureText(t).width + 8);
        const cx = x + s * 0.42;
        const cy = y - s * 0.42;
        ctx.beginPath();
        ctx.moveTo(cx - tw / 2 + 7.5, cy - 7.5);
        ctx.arc(cx + tw / 2 - 7.5, cy, 7.5, -Math.PI / 2, Math.PI / 2);
        ctx.arc(cx - tw / 2 + 7.5, cy, 7.5, Math.PI / 2, Math.PI * 1.5);
        ctx.closePath();
        ctx.fillStyle = st.color;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(6,8,16,.9)';
        ctx.stroke();
        ctx.fillStyle = '#0a0c16';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t, cx, cy + 0.5);
      } else if (V.zoom > 1.2 || b.sel) {
        ctx.font = '800 11px ' + FONT;
        const label = q.name || st.label;
        const hw = ctx.measureText(label).width / 2 + 3;
        if (labelHit(x, y + s / 2 + 9, hw, 7.5) && !b.sel) continue;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(5,7,14,.85)';
        ctx.strokeText(label, x, y + s / 2 + 3);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, x, y + s / 2 + 3);
      }
    }
  }
  V.shownPois = shown;
  V.drawnPois = V.placedN - firstPoi;
  // place names on top of the icons, nudged off them when possible
  drawPlaceLabels(ctx);
  // waypoint pin on top
  if (wp) drawPin(ctx, sxOf(wp.x), syOf(wp.z), 17, '#FF3D71');
  // player arrow: north-up → angle = π − yaw; always on top, outlined
  ctx.beginPath();
  ctx.arc(px, py, 15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(45,226,230,.18)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(45,226,230,.6)';
  ctx.stroke();
  drawArrow(ctx, px, py, Math.PI - yaw, 10, '#ffffff', 'rgba(6,8,16,.95)');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  updateScale();
}

const NICE = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
let scaleShown = 0;
function updateScale() {
  const n = V.nodes;
  if (!n) return;
  let m = NICE[NICE.length - 1];
  for (let i = 0; i < NICE.length; i++) {
    if (NICE[i] * V.zoom >= 56) {
      m = NICE[i];
      break;
    }
  }
  const w = Math.round(m * V.zoom);
  const key = m * 10000 + w;
  if (key === scaleShown) return;
  scaleShown = key;
  n.scaleTxt.textContent = m >= 1000 ? m / 1000 + ' km' : m + ' m';
  n.scaleBar.style.width = w + 'px';
}

function districtName(x, z) {
  const w = G.world;
  const d = w && typeof w.districtAt === 'function' ? w.districtAt(x, z) : null;
  return d && d.name ? d.name : '海上';
}

function fmtDist(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
}

function updateTitle() {
  const n = V.nodes;
  if (!n) return;
  const name = districtName(V.cx, V.cz);
  if (n.subText !== name) {
    n.subText = name;
    n.sub.textContent = name;
  }
}

// ------------------------------------------------------------------------------------------------
// selection card
// ------------------------------------------------------------------------------------------------

function closeCard() {
  V.selected = null;
  if (V.nodes) {
    V.nodes.card.classList.add('mg-hidden');
    V.root.classList.remove('card-open');
  }
  V.dirty = true;
}

function wpAt(x, z) {
  const wp = store.waypoint;
  return !!wp && Math.abs(wp.x - x) < 1 && Math.abs(wp.z - z) < 1;
}

function showCard(sel) {
  const n = V.nodes;
  if (!n) return;
  V.selected = sel;
  n.legend.classList.add('mg-hidden');
  focusPos(P);
  let title = '';
  let sub = '';
  let ico = 'pin';
  let color = '#FF3D71';
  let x = 0;
  let z = 0;
  if (sel.kind === 'poi') {
    const q = sel.ref;
    const st = poiStyle(q.type);
    title = q.name || st.label;
    x = q.x;
    z = q.z;
    sub = st.label + ' ・ ' + districtName(x, z);
    ico = st.icon;
    color = st.color;
  } else if (sel.kind === 'blip') {
    const bl = sel.ref;
    blipPos(bl, B);
    x = B.x;
    z = B.z;
    title = bl.label || 'マーカー';
    sub = districtName(x, z);
    ico = bl.icon || 'pin';
    color = bl.color;
  } else {
    x = sel.ref.x;
    z = sel.ref.z;
    title = '目的地';
    sub = districtName(x, z);
  }
  const dist = Math.hypot(x - P.x, z - P.z);
  n.cIcon.style.color = color;
  n.cIcon.innerHTML = icon(ico, 24);
  n.cTitle.textContent = title;
  n.cSub.textContent = sub + ' ・ ' + fmtDist(dist);
  n.cActions.textContent = '';
  const isWp = sel.kind === 'waypoint' || wpAt(x, z);
  const go = el('button', { class: 'mg-btn ' + (isWp ? '' : 'primary'), attrs: { type: 'button' } });
  go.innerHTML = icon(isWp ? 'close' : 'route', 18) + '<span class="lb">' + (isWp ? '目的地を解除' : 'ここへ向かう') + '</span>';
  onTap(go, () => {
    if (isWp) blipApi.setWaypoint(null);
    else {
      blipApi.setWaypoint(x, z);
      ui.notify('目的地を設定しました', { icon: 'pin', type: 'info', duration: 1.6, sound: false });
    }
    closeCard();
  });
  n.cActions.appendChild(go);
  if (sel.kind === 'poi' && sel.ref.type === 'safehouse') {
    const ft = el('button', { class: 'mg-btn cyan', attrs: { type: 'button' } });
    ft.innerHTML = icon('home', 18) + '<span class="lb">ファストトラベル</span>';
    onTap(ft, () => fastTravel(sel.ref));
    n.cActions.appendChild(ft);
  }
  n.card.classList.remove('mg-hidden');
  V.root.classList.add('card-open');
  V.dirty = true;
}

/** fast travel to a safehouse: emits `fasttravel:request {poi, handled}`; default = fade + teleport */
function fastTravel(poi) {
  const pol = G.police;
  if (pol && pol.level > 0) {
    ui.notify('手配中はファストトラベルできません', { type: 'bad', icon: 'star' });
    return;
  }
  const req = { poi, x: poi.x, y: poi.y, z: poi.z, handled: false };
  G.events.emit('fasttravel:request', req);
  if (req.handled) {
    if (ui.panelOpen === 'map') ui.closePanel();
    return;
  }
  if (ui.panelOpen === 'map') ui.closePanel();
  const p = G.player;
  if (!p || typeof p.teleport !== 'function') return;
  Promise.resolve(ui.fade(true, 0.35))
    .then(() => {
      if (p.vehicle && typeof p.exitVehicle === 'function') p.exitVehicle({ instant: true });
      const yaw = Number.isFinite(poi.yaw) ? poi.yaw + Math.PI : p.yaw;
      // stand 3 m in front of the door, facing the street
      const fx = Number.isFinite(poi.yaw) ? Math.sin(poi.yaw) * 3 : 0;
      const fz = Number.isFinite(poi.yaw) ? Math.cos(poi.yaw) * 3 : 0;
      p.teleport(poi.x + fx, NaN, poi.z + fz, Number.isFinite(poi.yaw) ? poi.yaw : yaw);
      G.events.emit('fasttravel:done', { poi });
      // (teleport() loaded the surroundings; lazy texture sets that did not fit into its budget
      // finish behind the fade: at most 2.5 s more)
      const tex = G.textures;
      if (!tex || !tex.lazy || typeof tex.settled !== 'function') return ui.fade(false, 0.45);
      return tex
        .settled(2.5)
        .catch(() => 0)
        .then(() => ui.fade(false, 0.45));
    })
    .then(() => ui.banner(poi.name || 'セーフハウス', districtName(poi.x, poi.z), { style: 'area', duration: 2.5 }))
    .catch(() => {});
}

// ------------------------------------------------------------------------------------------------
// gestures
// ------------------------------------------------------------------------------------------------

function local(e, out, fresh) {
  if (fresh || !V.rect) V.rect = V.canvas.getBoundingClientRect();
  const r = V.rect;
  out.x = e.clientX - r.left;
  out.y = e.clientY - r.top;
  return out;
}

const tmpPt = { x: 0, y: 0 };

function onDown(e) {
  e.preventDefault();
  if (V.pointers.size >= 2) return;
  try {
    V.canvas.setPointerCapture(e.pointerId);
  } catch (_) {
    /* synthetic pointers */
  }
  local(e, tmpPt, true);
  V.pointers.set(e.pointerId, { x: tmpPt.x, y: tmpPt.y, sx: tmpPt.x, sy: tmpPt.y, t: performance.now() });
  V.anim = false;
  V.follow = false;
  startGesture();
}

function startGesture() {
  const pts = [...V.pointers.values()];
  if (pts.length === 1) {
    V.gesture = { kind: 'pan', x: pts[0].x, y: pts[0].y, cx: V.cx, cz: V.cz, moved: 0, t: pts[0].t, tap: true };
  } else if (pts.length === 2) {
    const mx = (pts[0].x + pts[1].x) / 2;
    const my = (pts[0].y + pts[1].y) / 2;
    const d = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
    V.gesture = { kind: 'pinch', d, zoom: V.zoom, wx: toWorldX(mx), wz: toWorldZ(my), tap: false };
  }
}

function onMove(e) {
  const p = V.pointers.get(e.pointerId);
  if (!p) return;
  local(e, tmpPt);
  p.x = tmpPt.x;
  p.y = tmpPt.y;
  const g = V.gesture;
  if (!g) return;
  if (g.kind === 'pan' && V.pointers.size === 1) {
    const dx = p.x - g.x;
    const dy = p.y - g.y;
    g.moved = Math.max(g.moved, Math.abs(dx) + Math.abs(dy));
    if (g.moved > 8) g.tap = false;
    V.cx = V.tcx = g.cx - dx / V.zoom;
    V.cz = V.tcz = g.cz - dy / V.zoom;
    V.dirty = true;
  } else if (g.kind === 'pinch' && V.pointers.size === 2) {
    const pts = [...V.pointers.values()];
    const mx = (pts[0].x + pts[1].x) / 2;
    const my = (pts[0].y + pts[1].y) / 2;
    const d = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
    V.zoom = V.tzoom = clampZoom((g.zoom * d) / g.d);
    // keep the world point under the midpoint
    V.cx = V.tcx = g.wx - (mx - V.w / 2) / V.zoom;
    V.cz = V.tcz = g.wz - (my - V.h / 2) / V.zoom;
    V.dirty = true;
  }
}

function onUp(e) {
  const p = V.pointers.get(e.pointerId);
  if (!p) return;
  V.pointers.delete(e.pointerId);
  const g = V.gesture;
  if (g && g.kind === 'pan' && g.tap && performance.now() - g.t < 600 && e.type === 'pointerup') tapAt(p.x, p.y);
  if (V.pointers.size) {
    // pinch → pan with the remaining finger (no tap)
    startGesture();
    if (V.gesture) V.gesture.tap = false;
  } else V.gesture = null;
}

function onWheel(e) {
  e.preventDefault();
  local(e, tmpPt, true);
  zoomAt(tmpPt.x, tmpPt.y, Math.exp(-e.deltaY * 0.0016), false);
}

function tapAt(x, y) {
  // hit test drawn icons (topmost = last placed)
  let best = null;
  let bd = 26 * 26;
  for (let i = V.placedN - 1; i >= 0; i--) {
    const b = V.placed[i];
    if (b.kind === 'player') continue;
    const dx = b.x - x;
    const dy = b.y - y;
    const d2 = dx * dx + dy * dy;
    const lim = Math.max(b.r + 8, 20);
    if (d2 < lim * lim && d2 < bd) {
      bd = d2;
      best = b;
    }
  }
  if (G.audio) G.audio.play('ui_tap', { volume: 0.5 });
  if (best && best.kind === 'cluster') {
    // a cluster: zoom in around it
    closeCard();
    zoomAt(best.x, best.y, 2.4, true);
    return;
  }
  if (best) {
    showCard({ kind: best.kind, ref: best.ref });
    return;
  }
  if (V.selected) {
    closeCard();
    return;
  }
  // empty spot → waypoint
  const wx = toWorldX(x);
  const wz = toWorldZ(y);
  const w = G.world;
  if (w && typeof w.inBounds === 'function' && !w.inBounds(wx, wz)) return;
  blipApi.setWaypoint(wx, wz);
  G.input.vibrate(10);
  showCard({ kind: 'waypoint', ref: store.waypoint });
}

// ------------------------------------------------------------------------------------------------
// panel
// ------------------------------------------------------------------------------------------------

function buildLegend(node) {
  node.textContent = '';
  const head = el('div', { class: 'mg-mv-lh' });
  head.appendChild(el('b', { text: '凡例' }));
  head.appendChild(iconButton('close', { label: '閉じる', size: 'sm', variant: 'ghost', onTap: () => node.classList.add('mg-hidden') }));
  node.appendChild(head);
  const ex = el('div', { class: 'mg-mv-li' });
  const extra = [
    ['プレイヤー', 'nav', '#ffffff'],
    ['目的地', 'pin', '#FF3D71'],
    ['ミッション', 'mission', '#FFD23F'],
    ['捜索エリア', 'police', '#FF3D71'],
  ];
  for (const [label, ic, color] of extra) {
    ex.appendChild(el('div', { class: 'mg-mv-lr', html: '<em style="color:' + color + '">' + icon(ic, 16) + '</em><span>' + esc(label) + '</span>' }));
  }
  node.appendChild(el('div', { class: 'mg-mv-lg', text: '基本' }));
  node.appendChild(ex);
  for (let c = 1; c < POI_CATEGORIES.length; c++) {
    const cat = POI_CATEGORIES[c];
    const grid = el('div', { class: 'mg-mv-li' });
    for (const type in POI_TYPES) {
      const st = POI_TYPES[type];
      if (st.cat !== cat.id) continue;
      grid.appendChild(el('div', { class: 'mg-mv-lr', html: '<em style="color:' + st.color + '">' + icon(st.icon, 16) + '</em><span>' + esc(st.label) + '</span>' }));
    }
    node.appendChild(el('div', { class: 'mg-mv-lg', text: cat.label }));
    node.appendChild(grid);
  }
}

function buildChips(node) {
  node.textContent = '';
  const counts = {};
  const pois = (G.world && G.world.pois) || [];
  for (let i = 0; i < pois.length; i++) {
    const c = poiStyle(pois[i].type).cat;
    counts[c] = (counts[c] || 0) + 1;
  }
  // owned properties / vehicles (blips with a category kind, e.g. eco_world's kind 'base')
  for (const bl of store.blips.values()) {
    const c = blipCategory(bl.kind);
    if (c && !bl.radarOnly) counts[c] = (counts[c] || 0) + 1;
  }
  const chips = [];
  for (const cat of POI_CATEGORIES) {
    if (cat.id !== 'all' && !counts[cat.id]) continue;
    const ch = el('button', { class: 'mg-mv-chip' + (V.filter === cat.id ? ' on' : ''), attrs: { type: 'button', 'data-cat': cat.id } });
    ch.innerHTML =
      (cat.id === 'all' ? icon(cat.icon, 16) : '<span class="dot" style="color:' + cat.color + '"></span>') + '<span>' + esc(cat.label) + '</span>' + (cat.id !== 'all' ? '<i>' + counts[cat.id] + '</i>' : '');
    onTap(ch, () => {
      V.filter = cat.id;
      for (const c of chips) c.node.classList.toggle('on', c.id === cat.id);
      closeCard();
    });
    chips.push({ id: cat.id, node: ch });
    node.appendChild(ch);
  }
}

function openView(container, data) {
  injectCSS('mg-mapview', CSS);
  const root = container;
  V.root = root;
  root.textContent = '';
  const canvas = el('canvas', { class: 'mg-mv-canvas' });
  V.canvas = canvas;
  V.ctx = canvas.getContext('2d');
  root.appendChild(canvas);
  const top = el('div', { class: 'mg-mv-top' });
  const bar = el('div', { class: 'mg-mv-bar' });
  bar.appendChild(iconButton('back', { label: '戻る', onTap: () => ui.closePanel() }));
  const title = el('div', { class: 'mg-mv-title' });
  title.appendChild(el('b', { text: 'マップ' }));
  const sub = el('span', { text: '' });
  title.appendChild(sub);
  bar.appendChild(title);
  const legendBtn = iconButton('list', { label: '凡例', onTap: () => toggleLegend() });
  bar.appendChild(legendBtn);
  top.appendChild(bar);
  const chips = el('div', { class: 'mg-mv-chips fr' });
  buildChips(chips);
  top.appendChild(chips);
  // scroll fade cue: the row fades at the edge(s) that have more chips behind them
  const chipFade = () => {
    const max = chips.scrollWidth - chips.clientWidth;
    chips.classList.toggle('fl', chips.scrollLeft > 4);
    chips.classList.toggle('fr', max > 4 && chips.scrollLeft < max - 4);
  };
  chips.addEventListener('scroll', chipFade, { passive: true });
  requestAnimationFrame(chipFade);
  root.appendChild(top);
  const side = el('div', { class: 'mg-mv-side' });
  side.appendChild(iconButton('plus', { label: 'ズームイン', onTap: () => zoomAt(V.w / 2, V.h / 2, 1.8, true) }));
  side.appendChild(iconButton('minus', { label: 'ズームアウト', onTap: () => zoomAt(V.w / 2, V.h / 2, 1 / 1.8, true) }));
  side.appendChild(
    iconButton('locate', {
      label: '現在地',
      variant: 'accent',
      onTap: () => {
        focusPos(P);
        flyTo(P.x, P.z, Math.max(V.tzoom, 0.9));
        V.follow = true;
      },
    })
  );
  root.appendChild(side);
  const scale = el('div', { class: 'mg-mv-scale' });
  const scaleTxt = el('span', { text: '' });
  const scaleBar = el('i');
  scale.appendChild(scaleTxt);
  scale.appendChild(scaleBar);
  root.appendChild(scale);
  root.appendChild(el('div', { class: 'mg-mv-hint', text: 'タップで目的地を設定 ・ ピンチで拡大' }));
  const card = el('div', { class: 'mg-mv-card mg-hidden' });
  const ch = el('div', { class: 'mg-mv-ch' });
  const cIcon = el('div', { class: 'mg-mv-ci' });
  const ct = el('div', { class: 'mg-mv-ct' });
  const cTitle = el('b');
  const cSub = el('span');
  ct.appendChild(cTitle);
  ct.appendChild(cSub);
  ch.appendChild(cIcon);
  ch.appendChild(ct);
  ch.appendChild(iconButton('close', { label: '閉じる', size: 'sm', variant: 'ghost', onTap: () => closeCard() }));
  card.appendChild(ch);
  const cActions = el('div', { class: 'mg-mv-ca' });
  card.appendChild(cActions);
  root.appendChild(card);
  const legend = el('div', { class: 'mg-mv-legend mg-hidden' });
  root.appendChild(legend);
  V.nodes = { sub, subText: '', chips, card, cIcon, cTitle, cSub, cActions, legend, scaleTxt, scaleBar, legendBuilt: false };
  scaleShown = 0;

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('lostpointercapture', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  V.open = true;
  V.pointers.clear();
  V.gesture = null;
  V.selected = null;
  V.w = V.h = 0;
  measure();
  // initial view: around the player (district scale) or data.focus
  focusPos(P);
  const d = data || {};
  const fx = d.focus && Number.isFinite(d.focus.x) ? d.focus.x : P.x;
  const fz = d.focus && Number.isFinite(d.focus.z) ? d.focus.z : P.z;
  V.cx = V.tcx = fx;
  V.cz = V.tcz = fz;
  if (d.zoom === 0 && !d.focus) {
    const c = islandCentre({ x: 0, z: 0 });
    V.cx = V.tcx = c.x;
    V.cz = V.tcz = c.z;
  }
  const z0 = d.zoom !== undefined ? levelZoom(d.zoom) : V.lastZoom || 0.55;
  V.zoom = clampZoom(G.flags && G.flags.test ? z0 : z0 * 0.8);
  V.tzoom = clampZoom(z0);
  V.anim = V.zoom !== V.tzoom;
  V.follow = false;
  V.dirty = true;
  if (d.select) {
    const pois = (G.world && G.world.pois) || [];
    const q = pois.find((p) => p.id === d.select);
    if (q) {
      V.cx = V.tcx = q.x;
      V.cz = V.tcz = q.z;
      showCard({ kind: 'poi', ref: q });
    }
  }
  updateTitle();
  draw();
}

function toggleLegend() {
  const n = V.nodes;
  if (!n) return;
  if (!n.legendBuilt) {
    buildLegend(n.legend);
    n.legendBuilt = true;
  }
  const show = n.legend.classList.contains('mg-hidden');
  if (show) closeCard();
  n.legend.classList.toggle('mg-hidden', !show);
}

function levelZoom(z) {
  if (typeof z !== 'number' || !Number.isFinite(z)) return 0.55;
  if (z === 0) return Math.max(V.zmin, fitZoom());
  if (Number.isInteger(z) && z >= 0 && z < LEVELS.length) return LEVELS[z];
  return clampZoom(z);
}

function closeView() {
  V.lastZoom = V.tzoom;
  V.open = false;
  V.canvas = null;
  V.ctx = null;
  V.nodes = null;
  V.root = null;
  V.pointers.clear();
  V.gesture = null;
  V.selected = null;
}

export const mapView = {
  init() {
    ui.registerPanel('map', { layout: 'full', className: 'mg-mapview', modal: true, open: openView, close: closeView });
    G.events.on('renderer:resize', () => {
      if (V.open) measure();
    });
    G.events.on('ui:waypoint', () => {
      V.dirty = true;
    });
  },

  /** setFilter(categoryId) — the category chip filter ('all' or a POI_CATEGORIES id, e.g. 'base') */
  setFilter(id) {
    V.filter = typeof id === 'string' && id ? id : 'all';
    if (V.root) for (const n of V.root.querySelectorAll('.mg-mv-chip')) n.classList.toggle('on', n.dataset.cat === V.filter);
    V.dirty = true;
  },

  /** setZoom(level): 0 = whole island, 1 = district, 2 = street, or css px per meter */
  setZoom(z) {
    const nz = levelZoom(z);
    V.tzoom = nz;
    V.lastZoom = nz;
    if (V.open && z === 0) {
      const c = islandCentre({ x: 0, z: 0 });
      V.tcx = c.x;
      V.tcz = c.z;
      V.follow = false;
    }
    if (V.open) {
      V.anim = true;
      V.dirty = true;
    }
  },

  get state() {
    return V;
  },
  /** street-zoom terrain tiles {ready, pending, built, wanted} (pending / wanted: on screen) */
  get tileStats() {
    let r = 0;
    for (const t of tiles.values()) if (t.ready) r++;
    tileStats.ready = r;
    return tileStats;
  },
  /** builds the visible street-zoom tiles now (tests / screenshots); returns the count still missing */
  flushTiles(maxMs) {
    if (!V.open) return 0;
    const t0 = performance.now();
    const lim = maxMs > 0 ? maxMs : 4000;
    draw();
    while (performance.now() - t0 < lim) {
      pumpTiles(50);
      draw();
      if (!tileStats.pending) break;
    }
    return tileStats.pending;
  },

  tick(rdt) {
    if (!V.open || !V.canvas) return;
    if (V.anim) {
      const f = G.flags && G.flags.test ? 1 : 1 - Math.exp(-rdt * 10);
      V.zoom += (V.tzoom - V.zoom) * f;
      V.cx += (V.tcx - V.cx) * f;
      V.cz += (V.tcz - V.cz) * f;
      if (Math.abs(V.tzoom - V.zoom) < V.tzoom * 0.002 && Math.abs(V.tcx - V.cx) < 0.5 && Math.abs(V.tcz - V.cz) < 0.5) {
        V.zoom = V.tzoom;
        V.cx = V.tcx;
        V.cz = V.tcz;
        V.anim = false;
      }
      V.dirty = true;
    }
    if (V.zoom > 0.3) pumpTiles(G.time && G.time.paused ? 8 : 4);
    if (V.follow && !V.anim) {
      focusPos(P);
      if (Math.abs(P.x - V.cx) + Math.abs(P.z - V.cz) > 0.5) {
        V.cx = V.tcx = P.x;
        V.cz = V.tcz = P.z;
        V.dirty = true;
      }
    }
    V.timer -= rdt;
    if (V.timer <= 0) {
      V.timer = 0.25; // moving player / blips / route
      V.dirty = true;
      updateTitle();
    }
    if (V.dirty) draw();
  },
};

export default mapView;
