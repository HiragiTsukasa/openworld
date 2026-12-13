// MUGEN CITY — shared map state + drawing helpers for the radar (minimap.js) and the full map
// (mapview.js). Not a system. Holds the blip store behind G.ui.minimap, the waypoint, the police
// search area and the GPS route (G.roads.findPath, re-routed when the player leaves it).

import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { drawIcon } from './theme.js';

export const ROUTE_WAYPOINT = '#FF3D71';

/** blips / waypoint / search area / route (one instance) */
export const store = {
  blips: new Map(),
  waypoint: null, // {x, z}
  search: null, // {x, z, r, t}
  route: {
    xs: new Float32Array(512),
    zs: new Float32Array(512),
    n: 0,
    idx: 0,
    tx: 0,
    tz: 0,
    color: ROUTE_WAYPOINT,
    targetId: null, // 'waypoint' | blip id | null
    length: 0,
    calcAt: -1e9,
    checkAt: 0,
    failed: false,
    rev: 0,
  },
  rev: 0,
};

let autoId = 0;

/** colour → CSS string (numbers 0xRRGGBB accepted) */
export function cssColor(c, fallback) {
  if (typeof c === 'number' && Number.isFinite(c)) return '#' + (c & 0xffffff).toString(16).padStart(6, '0');
  if (typeof c === 'string' && c) return c;
  return fallback || '#FFD23F';
}

/** blip world position → out {x, y, z}; false when the blip has no live position */
export function blipPos(b, out) {
  const e = b.entity;
  if (e) {
    if (!e.pos || (e.alive === false && !b.keepDead) || e.removed) return false;
    out.x = e.pos.x;
    out.y = e.pos.y;
    out.z = e.pos.z;
    return true;
  }
  const p = b.pos;
  if (!p) return false;
  out.x = p.x;
  out.y = p.y || 0;
  out.z = p.z;
  return Number.isFinite(out.x) && Number.isFinite(out.z);
}

/** focus of the radar: the player's vehicle, the player, else the camera */
export function focusPos(out) {
  const p = G.player;
  const v = p && p.vehicle;
  const src = v && v.pos ? v.pos : p && p.pos ? p.pos : G.camera ? G.camera.position : null;
  if (src) {
    out.x = src.x;
    out.y = src.y;
    out.z = src.z;
  } else out.x = out.y = out.z = 0;
  return out;
}

/**
 * world extent covered by G.world.mapImage → {x0, z0, x1, z1, image, pending}. `pending`: the
 * image is still being painted in the background (real game, the first seconds after the loading
 * screen): `image` is null — draw without the underlay — and the extent is already right.
 */
const ext = { x0: -500, z0: -500, x1: 500, z1: 500, image: null, pending: false };
const tmpW = { x: 0, z: 0 };
export function mapExtent() {
  const w = G.world;
  let img = null;
  try {
    img = w && w.mapImage ? w.mapImage : null;
  } catch (_) {
    img = null;
  }
  const usable = !!(img && img.width > 0);
  ext.pending = usable && img.mgReady === false;
  ext.image = usable && !ext.pending ? img : null;
  if (usable && w.mapToWorld) {
    const a = w.mapToWorld(0, 0, tmpW);
    const x0 = a.x;
    const z0 = a.z;
    const b = w.mapToWorld(1, 1, tmpW);
    if (Number.isFinite(x0 + z0 + b.x + b.z) && b.x > x0 && b.z > z0) {
      ext.x0 = x0;
      ext.z0 = z0;
      ext.x1 = b.x;
      ext.z1 = b.z;
    }
  } else if (!ext.image) {
    const h = CONFIG.WORLD_HALF ? Math.min(CONFIG.WORLD_HALF, 600) : 500;
    ext.x0 = ext.z0 = -h;
    ext.x1 = ext.z1 = h;
  }
  return ext;
}

/**
 * finishMapImage() → true when the map image is painted. For an explicit look at the map (the
 * full map, the phone's map app): completes the background build synchronously (≤ 0.6 s once
 * per session, usually nothing: the build ends a few seconds after the loading screen).
 */
export function finishMapImage() {
  try {
    const img = G.world && G.world.mapImage;
    if (!img) return false;
    if (img.mgReady === false && typeof img.mgFinish === 'function') img.mgFinish();
    return img.mgReady !== false;
  } catch (_) {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------
// Blip store API (G.ui.minimap)
// ------------------------------------------------------------------------------------------------

export const blipApi = {
  blips: store.blips,

  /**
   * addBlip({id, pos|entity, icon, color, label, edge, big, route, blink, kind, keepDead, scale}) → id
   * Adds / replaces a radar + map blip. `edge: true` keeps it clamped to the radar rim when out of
   * range; `route: true` makes it the GPS target while no waypoint is set.
   */
  addBlip(b) {
    if (!b) return null;
    const id = b.id != null ? String(b.id) : 'blip' + ++autoId;
    const prev = store.blips.get(id);
    const blip = {
      id,
      pos: b.pos || null,
      entity: b.entity || null,
      icon: b.icon || null,
      color: cssColor(b.color, '#FFD23F'),
      label: b.label || '',
      edge: b.edge !== false && (b.edge === true || !!b.route || !!b.big),
      big: !!b.big,
      route: !!b.route,
      blink: !!b.blink,
      kind: b.kind || null,
      keepDead: !!b.keepDead,
      scale: b.scale || 1,
      radarOnly: !!b.radarOnly,
      mapOnly: !!b.mapOnly,
      t: prev ? prev.t : 0,
    };
    store.blips.set(id, blip);
    store.rev++;
    if (blip.route || (prev && prev.route)) invalidateRoute();
    return id;
  },

  /** removeBlip(id) */
  removeBlip(id) {
    const b = store.blips.get(String(id));
    if (!b) return;
    store.blips.delete(String(id));
    store.rev++;
    if (b.route) invalidateRoute();
  },

  /** getBlip(id) → blip | undefined */
  getBlip(id) {
    return store.blips.get(String(id));
  },

  /**
   * setWaypoint(x, z) / setWaypoint(null) — the player's map waypoint (GPS target, 3D marker).
   * Emits `ui:waypoint {x, z}` (or `null`).
   */
  setWaypoint(x, z) {
    if (x === null || x === undefined || !Number.isFinite(+x) || !Number.isFinite(+z)) {
      if (!store.waypoint) return;
      store.waypoint = null;
      G.events.emit('ui:waypoint', null);
    } else {
      store.waypoint = { x: +x, z: +z };
      G.events.emit('ui:waypoint', store.waypoint);
    }
    store.rev++;
    invalidateRoute();
  },

  /** the current waypoint {x, z} or null */
  get waypoint() {
    return store.waypoint;
  },

  /** setSearchArea(x, z, radius) / setSearchArea(null) — police search circle on radar + map */
  setSearchArea(x, z, radius) {
    if (x === null || x === undefined || !Number.isFinite(+x)) store.search = null;
    else store.search = { x: +x, z: +z, r: Math.max(5, +radius || 60), t: 0 };
    store.rev++;
  },

  /** the current search area {x, z, r} or null */
  get searchArea() {
    return store.search;
  },

  /** the GPS route: {n, xs, zs, idx, color, targetId, length} (read only) */
  get route() {
    return store.route;
  },
};

// ------------------------------------------------------------------------------------------------
// GPS route
// ------------------------------------------------------------------------------------------------

export function invalidateRoute() {
  store.route.calcAt = -1e9;
  store.route.checkAt = 0;
}

const _t = { x: 0, y: 0, z: 0 };
const _f = { x: 0, y: 0, z: 0 };

/** current GPS target → writes store.route.tx/tz/color/targetId; false when none */
function routeTarget() {
  const r = store.route;
  if (store.waypoint) {
    r.tx = store.waypoint.x;
    r.tz = store.waypoint.z;
    r.color = ROUTE_WAYPOINT;
    r.targetId = 'waypoint';
    return true;
  }
  for (const b of store.blips.values()) {
    if (!b.route) continue;
    if (!blipPos(b, _t)) continue;
    r.tx = _t.x;
    r.tz = _t.z;
    r.color = b.color;
    r.targetId = b.id;
    return true;
  }
  r.targetId = null;
  return false;
}

function computeRoute(fx, fz) {
  const r = store.route;
  r.n = 0;
  r.idx = 0;
  r.length = 0;
  r.failed = false;
  const roads = G.roads;
  let path = null;
  if (roads && typeof roads.findPath === 'function') {
    try {
      path = roads.findPath(fx, fz, r.tx, r.tz);
    } catch (_) {
      path = null;
    }
  }
  const pts = path && path.points;
  if (!pts || pts.length < 2) {
    r.failed = true;
    r.rev++;
    return;
  }
  const n = pts.length + 1;
  if (r.xs.length < n) {
    let cap = r.xs.length;
    while (cap < n) cap *= 2;
    r.xs = new Float32Array(cap);
    r.zs = new Float32Array(cap);
  }
  let k = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (k > 0 && Math.abs(p.x - r.xs[k - 1]) + Math.abs(p.z - r.zs[k - 1]) < 1.5) continue;
    r.xs[k] = p.x;
    r.zs[k] = p.z;
    k++;
  }
  // final leg to the target itself (off-road targets)
  const lx = r.xs[k - 1] - r.tx;
  const lz = r.zs[k - 1] - r.tz;
  if (lx * lx + lz * lz > 16) {
    r.xs[k] = r.tx;
    r.zs[k] = r.tz;
    k++;
  }
  r.n = k;
  r.length = path.length || 0;
  r.rev++;
}

/** squared distance from (x,z) to the route, searching near route.idx; advances idx */
function trackRoute(x, z) {
  const r = store.route;
  if (r.n < 2) return Infinity;
  let best = Infinity;
  let bi = r.idx;
  const end = Math.min(r.n - 1, r.idx + 40);
  for (let i = Math.max(0, r.idx - 2); i < end; i++) {
    const ax = r.xs[i];
    const az = r.zs[i];
    const dx = r.xs[i + 1] - ax;
    const dz = r.zs[i + 1] - az;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((x - ax) * dx + (z - az) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t - x;
    const pz = az + dz * t - z;
    const d2 = px * px + pz * pz;
    if (d2 < best) {
      best = d2;
      bi = t > 0.98 ? i + 1 : i;
    }
  }
  if (bi > r.idx) {
    r.idx = Math.min(bi, r.n - 2);
    r.rev++;
  }
  return best;
}

/**
 * updateRoute(dt) — keeps the GPS route current (called by the minimap system every frame).
 * Re-routes when the target changes / moves or the player strays > 30 m from the line; clears the
 * waypoint on arrival.
 */
export function updateRoute(now) {
  const r = store.route;
  const has = routeTarget();
  if (!has) {
    if (r.n) {
      r.n = 0;
      r.rev++;
    }
    return;
  }
  if (now < r.checkAt) return;
  r.checkAt = now + 0.35;
  focusPos(_f);
  const p = G.player;
  const inVeh = !!(p && p.vehicle);
  const dtx = _f.x - r.tx;
  const dtz = _f.z - r.tz;
  const dTarget = Math.sqrt(dtx * dtx + dtz * dtz);
  // arrival at the waypoint
  if (r.targetId === 'waypoint' && dTarget < (inVeh ? 28 : 12) && G.ready !== false && G.player) {
    blipApi.setWaypoint(null);
    if (G.ui && G.ui.notify) G.ui.notify('目的地に到着しました', { type: 'good', icon: 'pin', duration: 2.5 });
    if (G.audio) G.audio.play('bell', { volume: 0.5 });
    return;
  }
  let need = r.calcAt < -1e8;
  if (!need && r.n >= 2) {
    // target moved?
    const ex = r.xs[r.n - 1] - r.tx;
    const ez = r.zs[r.n - 1] - r.tz;
    if (ex * ex + ez * ez > 30 * 30) need = true;
    const off = trackRoute(_f.x, _f.z);
    if (off > (inVeh ? 32 * 32 : 45 * 45)) need = true;
  } else if (!need && r.failed && now - r.calcAt > 4) need = true;
  if (need && now - r.calcAt > (r.calcAt < -1e8 ? 0 : 1.2)) {
    r.calcAt = now;
    computeRoute(_f.x, _f.z);
    if (r.n >= 2) trackRoute(_f.x, _f.z);
  }
}

// ------------------------------------------------------------------------------------------------
// Road vectors
// ------------------------------------------------------------------------------------------------

let segRef = null;
let segCount = -1;
let bbox = new Float32Array(0);

const ROAD_W = {
  expressway: 16,
  arterial: 14,
  street: 8,
  alley: 5,
  rural: 7,
  dirt: 5,
  bridge: 14,
  runway: 45,
  taxiway: 18,
};

function ensureBoxes() {
  const segs = G.roads && G.roads.segments;
  if (!segs || !segs.length) return null;
  if (segs === segRef && segs.length === segCount) return segs;
  segRef = segs;
  segCount = segs.length;
  bbox = new Float32Array(segs.length * 4);
  for (let i = 0; i < segs.length; i++) {
    const pts = segs[i].points || [];
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (let j = 0; j < pts.length; j++) {
      const p = pts[j];
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.z < z0) z0 = p.z;
      if (p.z > z1) z1 = p.z;
    }
    bbox[i * 4] = x0;
    bbox[i * 4 + 1] = z0;
    bbox[i * 4 + 2] = x1;
    bbox[i * 4 + 3] = z1;
  }
  return segs;
}

function tracePass(ctx, segs, vx0, vz0, vx1, vz1, widthMul, minW, filter) {
  let lastW = -1;
  for (let i = 0; i < segs.length; i++) {
    const o = i * 4;
    if (bbox[o] > vx1 || bbox[o + 2] < vx0 || bbox[o + 1] > vz1 || bbox[o + 3] < vz0) continue;
    const s = segs[i];
    const main = s.type === 'expressway' || s.type === 'arterial' || s.type === 'bridge';
    if (filter === 1 && !main) continue;
    if (filter === 2 && main) continue;
    const pts = s.points;
    if (!pts || pts.length < 2) continue;
    const w = Math.max(minW, (s.width || ROAD_W[s.type] || 7) * widthMul);
    if (w !== lastW) {
      if (lastW > 0) ctx.stroke();
      ctx.beginPath();
      ctx.lineWidth = w;
      lastW = w;
    }
    ctx.moveTo(pts[0].x, pts[0].z);
    for (let j = 1; j < pts.length; j++) ctx.lineTo(pts[j].x, pts[j].z);
  }
  if (lastW > 0) ctx.stroke();
}

/**
 * drawRoads(ctx, vx0, vz0, vx1, vz1, mPerPx) — road network in world coordinates (the caller's
 * transform maps world x/z to pixels). Minor roads first, then main roads on top.
 */
export function drawRoads(ctx, vx0, vz0, vx1, vz1, mPerPx, theme) {
  const segs = ensureBoxes();
  if (!segs) return;
  const minW = mPerPx * (theme && theme.minPx ? theme.minPx : 1.6);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = theme && theme.casing ? theme.casing : 'rgba(4,6,14,.55)';
  tracePass(ctx, segs, vx0, vz0, vx1, vz1, 1.0, minW + mPerPx * 2.2, 0);
  ctx.strokeStyle = theme && theme.minor ? theme.minor : 'rgba(150,164,196,.62)';
  tracePass(ctx, segs, vx0, vz0, vx1, vz1, 0.72, minW, 2);
  ctx.strokeStyle = theme && theme.main ? theme.main : 'rgba(214,224,246,.86)';
  tracePass(ctx, segs, vx0, vz0, vx1, vz1, 0.78, minW * 1.35, 1);
}

const LOT_FILL = {
  park: '#2d5a3a',
  plaza: '#3d3f4c',
  parking: '#323745',
  farm: '#4f4a2f',
  industrial: '#3a3841',
  house: '#433e52',
};

/**
 * drawLots(ctx, vx0, vz0, vx1, vz1, mPerPx) — crisp lot footprints (G.world.lots) in world
 * coordinates, over the blurry map image when zoomed in.
 */
export function drawLots(ctx, vx0, vz0, vx1, vz1, mPerPx) {
  const lots = G.world && G.world.lots;
  if (!lots || !lots.length) return;
  const inset = Math.min(2, mPerPx * 1.5);
  let last = '';
  for (let i = 0; i < lots.length; i++) {
    const l = lots[i];
    const r = (l.w > l.d ? l.w : l.d) * 0.75;
    if (l.cx + r < vx0 || l.cx - r > vx1 || l.cz + r < vz0 || l.cz - r > vz1) continue;
    const f = LOT_FILL[l.zone] || '#3a3f55';
    if (f !== last) {
      ctx.fillStyle = f;
      last = f;
    }
    ctx.save();
    ctx.translate(l.cx, l.cz);
    ctx.rotate(-(l.yaw || 0));
    ctx.fillRect(-l.w * 0.5 + inset, -l.d * 0.5 + inset, l.w - inset * 2, l.d - inset * 2);
    ctx.restore();
  }
}

/** drawRoute(ctx, mPerPx, widthPx) — the GPS line in world coordinates */
export function drawRoute(ctx, mPerPx, widthPx, from) {
  const r = store.route;
  if (r.n < 2) return false;
  const i0 = Math.max(0, r.idx);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (from) ctx.moveTo(from.x, from.z);
  else ctx.moveTo(r.xs[i0], r.zs[i0]);
  for (let i = i0 + 1; i < r.n; i++) ctx.lineTo(r.xs[i], r.zs[i]);
  ctx.strokeStyle = 'rgba(6,8,16,.7)';
  ctx.lineWidth = mPerPx * (widthPx + 3);
  ctx.stroke();
  ctx.strokeStyle = r.color;
  ctx.lineWidth = mPerPx * widthPx;
  ctx.stroke();
  return true;
}

/**
 * drawBlipIcon(ctx, x, y, size, blip-like {icon, color, big}, alpha) — round badge + icon in
 * screen pixels (identity transform).
 */
export function drawBadge(ctx, x, y, size, iconName, color, opts) {
  const r = size / 2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = opts && opts.fill ? opts.fill : 'rgba(10,12,22,.92)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.09);
  ctx.strokeStyle = color;
  ctx.stroke();
  if (iconName) drawIcon(ctx, iconName, x, y, size * 0.62, opts && opts.iconColor ? opts.iconColor : color, 2.4);
  else {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** player arrow (screen px), pointing at screen angle a (0 = up, clockwise) */
export function drawArrow(ctx, x, y, a, s, fill, stroke) {
  const c = Math.cos(a);
  const sn = Math.sin(a);
  ctx.save();
  ctx.setTransform(c, sn, -sn, c, x, y);
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.72, s * 0.78);
  ctx.lineTo(0, s * 0.42);
  ctx.lineTo(-s * 0.72, s * 0.78);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, s * 0.28);
  ctx.strokeStyle = stroke || 'rgba(6,8,16,.85)';
  ctx.stroke();
  ctx.fillStyle = fill || '#ffffff';
  ctx.fill();
  ctx.restore();
}

/** police entities near (x, z) within r (reused out array) */
const copsOut = [];
const copCenter = { x: 0, y: 0, z: 0 };
const isCop = (e) => !!(e && e.alive !== false && G.police && typeof G.police.isCop === 'function' && G.police.isCop(e));
export function copsNear(x, z, r) {
  copsOut.length = 0;
  const ents = G.entities;
  if (!ents || typeof ents.query !== 'function' || !G.police || !(G.police.level > 0)) return copsOut;
  copCenter.x = x;
  copCenter.z = z;
  copCenter.y = 0;
  try {
    ents.query(copCenter, r, isCop, copsOut);
  } catch (_) {
    copsOut.length = 0;
  }
  return copsOut;
}

/** entity forward yaw → radians (falls back to 0) */
export function entityYaw(e) {
  if (Number.isFinite(e.yaw)) return e.yaw;
  if (e.vehicle && Number.isFinite(e.vehicle.yaw)) return e.vehicle.yaw;
  return 0;
}
