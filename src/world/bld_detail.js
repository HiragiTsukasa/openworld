// MUGEN CITY — buildings: LOD0 detail generation (pure helper, no system).
//
// detailBuilding(X, b) decorates one planned building (bld_plan.js) into the chunk buckets of the
// build context X (see buildings.js `makeBuildCtx`):
//   X.B          Builder (frame already set to the lot)
//   X.fac(id)    → Bucket for a facade id (merged per chunk)
//   X.struct / X.tile / X.metal / X.glass / X.sign / X.neon   Buckets
//   X.col(hex)   → linear [r, g, b] (cached);  X.grey(v) → [v, v, v]
//   X.box(...)   collider box (lot-local), X.hull(points) collider hull
//   X.pane(...)  register a breakable shop-window pane (vertex range of X.glass)
//   X.atlas      SignAtlas;  X.metrics(facId) → {bay, floor, tileW, tileH}
// All coordinates are lot-local (x along the frontage, +z = street side, y up from lot.y).

import { RNG } from '../core/rng.js';
import { G } from '../core/game.js';
import { U } from './bld_atlas.js';
import { PALETTE, facadeKind, tintOf, craneMastX } from './bld_shared.js';

const FRONT = 1, BACK = 2, RIGHT = 4, LEFT = 8, TOP = 16, BOTTOM = 32;
const SIDES = FRONT | BACK | RIGHT | LEFT;

// ------------------------------------------------------------------------------------------------
// slopes: retaining walls along stepped lot edges, foundation plinths (bld_plan `lotBanks`)
// ------------------------------------------------------------------------------------------------

const WALL_COL = 0x9b978e;
const PLINTH_COL = 0x8e8a82;
/** lot edges (the street front z1 is left open for doors / shopfronts): [outward normal x, z] */
const WALL_EDGES = [[0, -1], [1, 0], [-1, 0]];

/**
 * lotWalls(X, lot) — concrete retaining walls (擁壁) just inside the back / side edges of a lot on a
 * slope, in ~4 m stepped sections: up to the higher ground beyond the edge (+0.15 m), or down to
 * the lower ground with a 0.45 m parapet where the lot is a terrace. Visual only (the terrain
 * collider carries the bank).
 */
function lotWalls(X, lot) {
  const W = G.world;
  if (!W || typeof W.heightAt !== 'function') return;
  const B = X.B;
  const col = X.col(WALL_COL);
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const hw = lot.w / 2;
  const hd = lot.d / 2;
  const T = 0.3;
  const at = (lx, lz) => W.heightAt(lot.cx + lx * c + lz * s, lot.cz - lx * s + lz * c) - lot.y;
  for (const [nx, nz] of WALL_EDGES) {
    const L = nx ? lot.d : lot.w;
    const n = Math.max(1, Math.round(L / 4));
    for (let i = 0; i < n; i++) {
      const a0 = -L / 2 + (L * i) / n;
      const a1 = -L / 2 + (L * (i + 1)) / n;
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = 0; j < 3; j++) {
        const a = a0 + ((a1 - a0) * j) / 2;
        const v = nx ? at(nx * (hw + 1.2), a) : at(a, nz * (hd + 1.2));
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
      let y0;
      let y1;
      if (hi > 0.8) {
        y0 = -0.6;
        y1 = Math.min(hi, 6) + 0.15;
      } else if (lo < -0.8) {
        y0 = Math.max(lo, -9) - 0.5;
        y1 = 0.45;
      } else continue;
      if (nx) {
        const x0 = nx > 0 ? hw - T : -hw;
        B.box(X.struct, x0, y0, a0, x0 + T, y1, a1, col, SIDES | TOP);
      } else {
        const z0 = nz > 0 ? hd - T : -hd;
        B.box(X.struct, a0, y0, z0, a1, y1, z0 + T, col, SIDES | TOP);
      }
    }
  }
}

/** plinth(X, b) — a concrete foundation under the ground-standing parts, down to b.plinth */
function plinth(X, b) {
  const col = X.col(PLINTH_COL);
  for (const p of b.parts) {
    if (p.y0 > -1.1 || p.kind === 'core' || p.kind === 'skeleton') continue;
    X.B.box(X.struct, p.x0 + 0.02, b.plinth, p.z0 + 0.02, p.x1 - 0.02, p.y0 + 0.05, p.z1 - 0.02, col, SIDES);
  }
}

// ------------------------------------------------------------------------------------------------
// entry
// ------------------------------------------------------------------------------------------------

/** detailBuilding(X, b) — full LOD0 geometry + colliders for one building */
export function detailBuilding(X, b) {
  const rng = new RNG(((b.lot.seed >>> 0) ^ Math.imul(b.k + 1, 0x9e3779b1)) >>> 0);
  X.rng = rng;
  X.b = b;
  if (b.k === 0 && X.plan && X.plan.bank) lotWalls(X, b.lot);
  if (b.plinth) plinth(X, b);
  switch (b.type) {
    case 'tower':
    case 'hotel':
      return tower(X, b, rng);
    case 'office':
      return office(X, b, rng);
    case 'zakkyo':
      return zakkyo(X, b, rng);
    case 'apartment':
    case 'resort':
      return apartment(X, b, rng);
    case 'danchi':
      return danchi(X, b, rng);
    case 'shophouse':
    case 'shophouse_flat':
      return shophouse(X, b, rng);
    case 'machiya':
      return machiya(X, b, rng);
    case 'kura':
      return kura(X, b, rng);
    case 'ryokan':
    case 'farmhouse':
      return ryokan(X, b, rng);
    case 'house':
      return house(X, b, rng);
    case 'villa':
      return villa(X, b, rng);
    case 'warehouse':
    case 'barn':
      return warehouse(X, b, rng);
    case 'factory':
      return factory(X, b, rng);
    case 'garage':
      return garage(X, b, rng);
    case 'school':
      return school(X, b, rng);
    case 'adobe':
      return adobe(X, b, rng);
    case 'greenhouse':
      return greenhouse(X, b, rng);
    case 'construction':
      return construction(X, b, rng);
    default:
      for (const p of b.parts) genericPart(X, b, p, rng);
  }
}

// ------------------------------------------------------------------------------------------------
// generic pieces
// ------------------------------------------------------------------------------------------------

/** walls of a part: facade texture above facBase, plain base band below; returns nothing */
function walls(X, p, faces, baseCol, opts) {
  const B = X.B;
  const f = faces === undefined ? SIDES : faces;
  if (p.fac >= 0) {
    const M = X.metrics(p.fac);
    const bucket = X.fac(p.fac);
    const yb = Math.max(p.y0, p.facBase);
    const tint = tintOf(p, X.b ? X.b.id : 0);
    // stable per-building texture offsets (whole bays / floors keep windows aligned)
    const uOff = (X.b.id % M.bays) * M.bay;
    const vShift = ((X.b.id >> 2) % M.floors) * M.floor;
    if (p.y1 > yb + 0.01) B.walls(bucket, p.x0, p.z0, p.x1, p.z1, yb, p.y1, M.tileW, M.tileH, p.facBase - vShift, uOff, tint, f);
    if (yb > p.y0 + 0.01) {
      const bf = opts && opts.baseFaces !== undefined ? opts.baseFaces : f;
      if (bf) B.box(X.struct, p.x0, p.y0, p.z0, p.x1, yb, p.z1, X.col(baseCol || 0x9a958c), bf & SIDES);
    }
  } else {
    const yb = Math.max(p.y0, Math.min(p.y1, p.facBase || 0));
    if (p.y1 > yb + 0.01) B.box(X.struct, p.x0, yb, p.z0, p.x1, p.y1, p.z1, X.col(p.wall), f & SIDES);
    if (yb > p.y0 + 0.01) {
      const bf = opts && opts.baseFaces !== undefined ? opts.baseFaces : f;
      if (bf & SIDES) B.box(X.struct, p.x0, p.y0, p.z0, p.x1, yb, p.z1, X.col(p.wall), bf & SIDES);
    }
  }
}

/** flat roof slab + parapet with coping; collider box for the volume + parapet walls */
function flatRoof(X, p, opts) {
  const B = X.B;
  const ph = p.parapet;
  const roofCol = X.col(p.roofCol);
  const t = 0.25;
  B.floorQuad(X.struct, p.x0, p.z0, p.x1, p.z1, p.y1 + 0.02, roofCol);
  if (ph > 0.05) {
    const pc = X.col(opts && opts.parapetCol !== undefined ? opts.parapetCol : p.fac >= 0 ? 0xb7b2a8 : p.wall);
    const top = p.y1 + ph;
    // outer faces
    B.box(X.struct, p.x0, p.y1, p.z0, p.x1, top, p.z1, pc, SIDES);
    // inner faces
    B.panelZ(X.struct, p.x0 + t, p.x1 - t, p.y1, top - 0.08, p.z1 - t, 0, 0, 1, 1, pc, true);
    B.panelZ(X.struct, p.x0 + t, p.x1 - t, p.y1, top - 0.08, p.z0 + t, 0, 0, 1, 1, pc, false);
    B.panelX(X.struct, p.z0 + t, p.z1 - t, p.y1, top - 0.08, p.x1 - t, 0, 0, 1, 1, pc, true);
    B.panelX(X.struct, p.z0 + t, p.z1 - t, p.y1, top - 0.08, p.x0 + t, 0, 0, 1, 1, pc, false);
    // coping (slightly proud, lighter)
    const cc = X.col(0xd8d4cb);
    const o = 0.06;
    B.box(X.struct, p.x0 - o, top - 0.08, p.z1 - t, p.x1 + o, top, p.z1 + o, cc, FRONT | TOP | BOTTOM | LEFT | RIGHT);
    B.box(X.struct, p.x0 - o, top - 0.08, p.z0 - o, p.x1 + o, top, p.z0 + t, cc, BACK | TOP | BOTTOM | LEFT | RIGHT);
    B.box(X.struct, p.x1 - t, top - 0.08, p.z0 + t, p.x1 + o, top, p.z1 - t, cc, RIGHT | TOP | BOTTOM);
    B.box(X.struct, p.x0 - o, top - 0.08, p.z0 + t, p.x0 + t, top, p.z1 - t, cc, LEFT | TOP | BOTTOM);
    if (!(opts && opts.noCollider)) {
      X.box(p.x0, p.y1, p.z1 - t, p.x1, top, p.z1);
      X.box(p.x0, p.y1, p.z0, p.x1, top, p.z0 + t);
      X.box(p.x0, p.y1, p.z0 + t, p.x0 + t, top, p.z1 - t);
      X.box(p.x1 - t, p.y1, p.z0 + t, p.x1, top, p.z1 - t);
    }
  }
  if (!(opts && opts.noCollider)) X.box(p.x0, p.y0, p.z0, p.x1, p.y1, p.z1);
}

/** pitched roof (gable / hip) + ridge cap + collider (box body + hull roof) */
function pitchedRoof(X, p, opts) {
  const B = X.B;
  const rc = X.col(p.roofCol);
  const bucket = opts && opts.metal ? X.metal : X.tile;
  const endCol = X.col(opts && opts.endCol !== undefined ? opts.endCol : p.wall);
  if (p.roof === 'hip') {
    B.hip(bucket, p.x0, p.z0, p.x1, p.z1, p.y1, p.roofH, p.over, rc);
  } else {
    B.gable(bucket, p.x0, p.z0, p.x1, p.z1, p.y1, p.roofH, p.ridgeX, p.over, rc, X.struct, endCol);
  }
  // ridge cap
  const dark = X.col(shade(p.roofCol, 0.7));
  const W = p.x1 - p.x0, D = p.z1 - p.z0;
  const yr = p.y1 + p.roofH;
  if (p.roof === 'gable' || W !== D) {
    if ((p.roof === 'gable' && p.ridgeX) || (p.roof === 'hip' && W >= D)) {
      const inset = p.roof === 'hip' ? D * 0.5 : -p.over;
      const zm = (p.z0 + p.z1) * 0.5;
      if (p.x1 - inset > p.x0 + inset) B.box(X.struct, p.x0 + inset, yr - 0.08, zm - 0.14, p.x1 - inset, yr + 0.12, zm + 0.14, dark, SIDES | TOP);
    } else {
      const inset = p.roof === 'hip' ? W * 0.5 : -p.over;
      const xm = (p.x0 + p.x1) * 0.5;
      if (p.z1 - inset > p.z0 + inset) B.box(X.struct, xm - 0.14, yr - 0.08, p.z0 + inset, xm + 0.14, yr + 0.12, p.z1 - inset, dark, SIDES | TOP);
    }
  }
  if (!(opts && opts.noCollider)) {
    X.box(p.x0, p.y0, p.z0, p.x1, p.y1, p.z1);
    roofHull(X, p);
  }
}

function roofHull(X, p) {
  const y = p.y1;
  const h = p.roofH;
  const W = p.x1 - p.x0, D = p.z1 - p.z0;
  if (p.roof === 'hip') {
    const half = Math.min(W, D) * 0.5;
    if (W >= D) {
      const zm = (p.z0 + p.z1) * 0.5;
      X.hull([p.x0, y, p.z0, p.x1, y, p.z0, p.x1, y, p.z1, p.x0, y, p.z1, p.x0 + half, y + h, zm, Math.max(p.x0 + half, p.x1 - half) + 0.01, y + h, zm]);
    } else {
      const xm = (p.x0 + p.x1) * 0.5;
      X.hull([p.x0, y, p.z0, p.x1, y, p.z0, p.x1, y, p.z1, p.x0, y, p.z1, xm, y + h, p.z0 + half, xm + 0.01, y + h, Math.max(p.z0 + half, p.z1 - half)]);
    }
  } else if (p.ridgeX) {
    const zm = (p.z0 + p.z1) * 0.5;
    X.hull([p.x0, y, p.z0, p.x1, y, p.z0, p.x1, y, p.z1, p.x0, y, p.z1, p.x0, y + h, zm, p.x1, y + h, zm]);
  } else {
    const xm = (p.x0 + p.x1) * 0.5;
    X.hull([p.x0, y, p.z0, p.x1, y, p.z0, p.x1, y, p.z1, p.x0, y, p.z1, xm, y + h, p.z0, xm, y + h, p.z1]);
  }
}

function genericPart(X, b, p, rng) {
  walls(X, p);
  if (p.roof === 'gable' || p.roof === 'hip') pitchedRoof(X, p);
  else flatRoof(X, p);
  void b;
  void rng;
}

function shade(hex, f) {
  const r = Math.min(255, ((hex >> 16) & 255) * f) | 0;
  const g = Math.min(255, ((hex >> 8) & 255) * f) | 0;
  const bl = Math.min(255, (hex & 255) * f) | 0;
  return (r << 16) | (g << 8) | bl;
}


// ------------------------------------------------------------------------------------------------
// street faces (corner lots get active ground floors on every street side)
// ------------------------------------------------------------------------------------------------

const FACE_K = { [FRONT]: 0, [RIGHT]: 1, [BACK]: 2, [LEFT]: 3 };

/** street-facing faces of a part (lot sides that touch a street and the part reaches) */
function streetFaces(X, p) {
  const sides = X.plan ? X.plan.sides : 1;
  const lot = X.lot;
  const m = 3.2;
  let f = 0;
  if (sides & 1 && p.z1 > lot.d / 2 - m - 2.5) f |= FRONT;
  if (sides & 2 && p.z0 < -lot.d / 2 + m) f |= BACK;
  if (sides & 4 && p.x1 > lot.w / 2 - m) f |= RIGHT;
  if (sides & 8 && p.x0 < -lot.w / 2 + m) f |= LEFT;
  return f;
}

/**
 * partyCover(X, b, p) → {f, h: [left, right]}: the LEFT / RIGHT faces of part p that stand against
 * a neighbour (a row neighbour in the lot, or a building on the neighbouring lot right against the
 * lot edge, plan.party) and how high (lot-relative y) that neighbour covers them. Only that much of
 * the wall is plain: a side above a lower neighbour shows the facade.
 */
function partyCover(X, b, p) {
  const out = { f: 0, h: [0, 0] };
  const plan = X.plan;
  const lot = X.lot;
  if (!plan || !lot) {
    out.f = LEFT | RIGHT;
    out.h[0] = out.h[1] = p.y1;
    return out;
  }
  for (let k = 0; k < 2; k++) {
    const face = k ? RIGHT : LEFT;
    let cover = 0;
    const list = plan.buildings || [];
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === b || !o.parts || !o.parts[0]) continue;
      const q = o.parts[0];
      const gap = face === LEFT ? p.x0 - q.x1 : q.x0 - p.x1;
      const overlap = Math.min(p.z1, q.z1) - Math.max(p.z0, q.z0);
      if (gap > -0.5 && gap < 2.5 && overlap > (p.z1 - p.z0) * 0.5 && q.y1 > cover) cover = q.y1;
    }
    if (!cover) {
      const atEdge = face === LEFT ? p.x0 < -lot.w / 2 + 2.5 : p.x1 > lot.w / 2 - 2.5;
      const party = plan.party === undefined ? 2 | 4 | 8 : plan.party;
      if (atEdge && party & (face === LEFT ? 8 : 4)) cover = neighbourTop(lot, face === LEFT ? -lot.w / 2 - 1.5 : lot.w / 2 + 1.5, p);
    }
    if (cover > p.y0 + 3) {
      out.f |= face;
      out.h[k] = Math.min(cover, p.y1);
    }
  }
  return out;
}

/** lowest wall top (lot-relative) of the neighbouring lot's buildings at local x = lx along part p, 0 on a gap */
function neighbourTop(lot, lx, p) {
  const Bs = G.buildings;
  if (!Bs || typeof Bs.at !== 'function') return p.y1;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  let top = Infinity;
  for (const f of [0.2, 0.5, 0.8]) {
    const lz = p.z0 + (p.z1 - p.z0) * f;
    const o = Bs.at(lot.cx + lx * c + lz * s, lot.cz - lx * s + lz * c);
    if (!o || o.lot === lot) return 0;
    const t = o.lot.y + (o.roofRel !== undefined ? o.roofRel : o.height) - lot.y;
    if (t < top) top = t;
  }
  return top === Infinity ? 0 : top;
}

/** the part expressed in a frame rotated so that `face` becomes the front (+z) */
function rotPart(p, k) {
  const q = Object.assign({}, p);
  if (k === 1) {
    q.x0 = -p.z1; q.x1 = -p.z0; q.z0 = p.x0; q.z1 = p.x1;
  } else if (k === 2) {
    q.x0 = -p.x1; q.x1 = -p.x0; q.z0 = -p.z1; q.z1 = -p.z0;
  } else if (k === 3) {
    q.x0 = p.z0; q.x1 = p.z1; q.z0 = -p.x1; q.z1 = -p.x0;
  }
  return q;
}

/** onFace(X, p, face, fn(q)) — run a front-face decorator on another face of the part */
function onFace(X, p, face, fn) {
  const k = FACE_K[face] || 0;
  if (k === 0) return fn(p);
  X.B.quarter(k);
  try {
    return fn(rotPart(p, k));
  } finally {
    X.B.quarter(0);
  }
}

/** shop fronts on the side / back street faces of a ground floor (front handled by the caller) */
function sideShops(X, p, faces, h, o) {
  for (const f of [RIGHT, LEFT, BACK]) {
    if (!(faces & f)) continue;
    onFace(X, p, f, (q) => {
      const W = q.x1 - q.x0;
      if (W < 3.5) {
        X.B.box(X.struct, q.x0, q.y0, q.z1 - 0.3, q.x1, h, q.z1, X.col(0x8f8a82), FRONT);
        return;
      }
      shopFront(X, q, q.x0, q.x1, h - 0.3, Object.assign({ fillTo: h }, o || {}));
    });
  }
}

// ------------------------------------------------------------------------------------------------
// ground floors
// ------------------------------------------------------------------------------------------------

const INTERIORS = [U.konbini, U.restaurant, U.boutique, U.lobby];

/**
 * shopFront(X, p, x0, x1, h, opts) — shop units along the front face (z = p.z1) between x0..x1
 * from y = 0 to h: pilasters, recessed lit glass, sign band, optional awnings.
 * opts: {signStyle, neon, awning, poiSlot, units}
 */
function shopFront(X, p, x0, x1, h, opts) {
  const B = X.B;
  const rng = X.rng;
  const o = opts || {};
  const z = p.z1;
  const W = x1 - x0;
  const n = o.units || Math.max(1, Math.round(W / rng.range(5, 8)));
  const uw = W / n;
  const pil = X.col(o.pilCol !== undefined ? o.pilCol : rng.pick([0x9f9a90, 0x6f6a64, 0xc9c3b6, 0x3c3f44]));
  const frame = X.col(0x2a2d31);
  const glassH = h - 1.25;
  const signY0 = glassH + 0.12;
  const signY1 = h - 0.12;
  // recess back wall (under the glass) — dark
  for (let i = 0; i < n; i++) {
    const ux0 = x0 + i * uw;
    const ux1 = ux0 + uw;
    // pilaster
    B.box(X.struct, ux0, p.y0, z - 0.2, ux0 + 0.45, h, z + 0.12, pil, FRONT | LEFT | RIGHT);
    if (i === n - 1) B.box(X.struct, ux1 - 0.45, p.y0, z - 0.2, ux1, h, z + 0.12, pil, FRONT | LEFT | RIGHT);
    const gx0 = ux0 + 0.45;
    const gx1 = ux1 - (i === n - 1 ? 0.45 : 0);
    // stall riser + glass (recessed 0.2)
    B.box(X.struct, gx0, p.y0, z - 0.25, gx1, 0.45, z - 0.15, frame, FRONT | TOP);
    const cell = o.interior !== undefined ? o.interior : INTERIORS[(X.b.id + i) % 4];
    const uv = X.atlas.u[cell].uv;
    const v0 = X.glass.vn;
    B.sign(X.glass, gx0, gx1, 0.45, glassH, z - 0.2, uv, X.grey(1));
    X.pane(v0, 4, (gx0 + gx1) * 0.5, (0.45 + glassH) * 0.5, z - 0.2, gx1 - gx0, glassH - 0.45);
    // mullion + transom frame
    B.box(X.struct, gx0, glassH - 0.04, z - 0.22, gx1, glassH + 0.12, z - 0.12, frame, FRONT | BOTTOM);
    const mid = (gx0 + gx1) * 0.5;
    B.box(X.struct, mid - 0.04, 0.45, z - 0.22, mid + 0.04, glassH, z - 0.14, frame, FRONT | LEFT | RIGHT);
    // sign band
    let slot;
    let neon = !!o.neon;
    if (o.poiSlot !== undefined && i === 0) {
      slot = X.atlas.h[o.poiSlot];
      neon = slot.neon;
    } else {
      slot = X.atlas.h[X.atlas.pickH(rng, neon ? 'neon' : o.signStyle || 'box')];
      neon = slot.neon;
    }
    B.box(X.struct, gx0 - 0.05, signY0 - 0.05, z - 0.18, gx1 + 0.05, signY1 + 0.05, z + 0.16, frame, FRONT | TOP | BOTTOM | LEFT | RIGHT);
    const sw = Math.min(gx1 - gx0 - 0.2, (signY1 - signY0) * 4.2);
    const scx = (gx0 + gx1) * 0.5;
    B.sign(neon ? X.neon : X.sign, scx - sw / 2, scx + sw / 2, signY0, signY1, z + 0.17, slot.uv, X.grey(1));
    // awning
    if (o.awning && rng.chance(0.7)) {
      const ac = X.col(rng.pick(PALETTE.awning));
      const ay = glassH + 0.05;
      const depth = rng.range(0.9, 1.4);
      B.quad(X.struct, gx0, ay - 0.55, z + depth, gx1, ay - 0.55, z + depth, gx1, ay + 0.1, z + 0.1, gx0, ay + 0.1, z + 0.1, 0, 0, 1, 0, 1, 1, 0, 1, ac);
      B.quad(X.struct, gx0, ay - 0.55, z + depth, gx0, ay - 0.55, z + 0.1, gx1, ay - 0.55, z + 0.1, gx1, ay - 0.55, z + depth, 0, 0, 1, 0, 1, 1, 0, 1, X.col(shade(rng.pick(PALETTE.awning), 0.6)));
      B.box(X.struct, gx0, ay - 0.85, z + depth - 0.02, gx1, ay - 0.55, z + depth + 0.02, ac, FRONT | LEFT | RIGHT | BOTTOM);
    }
  }
  // soffit / lintel above the units up to the facade start
  if (o.fillTo && o.fillTo > h + 0.01) B.box(X.struct, x0, h, z - 0.2, x1, o.fillTo, z, pil, FRONT);
}

/** glass lobby with canopy and nameplate in the middle of the front face */
function lobby(X, p, cx, w, h, slotIdx) {
  const B = X.B;
  const z = p.z1;
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const frame = X.col(0x2b2f34);
  const v0 = X.glass.vn;
  B.sign(X.glass, x0, x1, 0, h - 0.4, z - 0.3, X.atlas.u[U.lobby].uv, X.grey(1));
  X.pane(v0, 4, cx, (h - 0.4) * 0.5, z - 0.3, w, h - 0.4);
  B.box(X.struct, x0 - 0.1, h - 0.45, z - 0.32, x1 + 0.1, h, z, frame, FRONT | BOTTOM);
  for (let k = 0; k <= 4; k++) {
    const x = x0 + (w * k) / 4;
    B.box(X.struct, x - 0.05, 0, z - 0.34, x + 0.05, h - 0.4, z - 0.26, frame, FRONT | LEFT | RIGHT);
  }
  // reveal (jambs) so the recess reads
  B.box(X.struct, x0 - 0.3, 0, z - 0.3, x0, h, z, X.col(0x8c877e), RIGHT);
  B.box(X.struct, x1, 0, z - 0.3, x1 + 0.3, h, z, X.col(0x8c877e), LEFT);
  // canopy
  const cd = 2.2;
  const cy = h + 0.15;
  const cc = X.col(0xd9d6cf);
  B.box(X.struct, x0 - 0.8, cy, z, x1 + 0.8, cy + 0.28, z + cd, cc, FRONT | LEFT | RIGHT | TOP | BOTTOM);
  // canopy downlights (warm strip, glows at night)
  ceilingQuad(B, X.sign, x0 - 0.4, x1 + 0.4, z + 0.4, z + cd - 0.4, cy - 0.01, X.atlas.u[U.warm].uv, X.grey(1));
  // nameplate
  if (slotIdx !== undefined && slotIdx >= 0) {
    const slot = X.atlas.h[slotIdx];
    const sw = Math.min(w + 1, 6);
    B.sign(slot.neon ? X.neon : X.sign, cx - sw / 2, cx + sw / 2, cy + 0.3, cy + 0.3 + sw / 4, z + cd + 0.01, slot.uv, X.grey(1));
    B.box(X.struct, cx - sw / 2 - 0.05, cy + 0.28, z + cd - 0.12, cx + sw / 2 + 0.05, cy + 0.32 + sw / 4, z + cd, frame, FRONT | LEFT | RIGHT | TOP);
  }
}

// horizontal atlas quad facing down/up (Builder.sign only does vertical planes)
function ceilingQuad(B, bucket, x0, x1, z0, z1, y, uv, col) {
  B.quad(bucket, x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1, uv.u0, uv.v1, uv.u1, uv.v1, uv.u1, uv.v0, uv.u0, uv.v0, col);
}

// ------------------------------------------------------------------------------------------------
// roof clutter
// ------------------------------------------------------------------------------------------------

function roofClutter(X, p, rng, o) {
  const B = X.B;
  const W = p.x1 - p.x0;
  const D = p.z1 - p.z0;
  const y = p.y1;
  const area = W * D;
  if (area < 30) return;
  // the roof centre stays clear: G.buildings.randomRoof() drops people / pickups there
  const mx = (p.x0 + p.x1) * 0.5, mz = (p.z0 + p.z1) * 0.5;
  const used = [[mx - 1.5, mz - 1.5, mx + 1.5, mz + 1.5]];
  const free = (x0, z0, x1, z1) => {
    for (const u of used) if (x0 < u[2] + 0.4 && x1 > u[0] - 0.4 && z0 < u[3] + 0.4 && z1 > u[1] - 0.4) return false;
    used.push([x0, z0, x1, z1]);
    return true;
  };
  const m = 0.9;
  const tryPlace = (w, d) => {
    for (let t = 0; t < 6; t++) {
      const x0 = rng.range(p.x0 + m, Math.max(p.x0 + m, p.x1 - m - w));
      const z0 = rng.range(p.z0 + m, Math.max(p.z0 + m, p.z1 - m - d));
      if (x0 + w > p.x1 - m + 0.01 || z0 + d > p.z1 - m + 0.01) continue;
      if (free(x0, z0, x0 + w, z0 + d)) return [x0, z0];
    }
    return null;
  };
  if (o && o.reserve) used.push(o.reserve);
  // stair head
  if (!(o && o.noStair) && area > 70) {
    const pos = tryPlace(3.2, 4.2);
    if (pos) {
      const [x0, z0] = pos;
      const c = X.col(0xc9c4ba);
      B.box(X.struct, x0, y, z0, x0 + 3.2, y + 2.7, z0 + 4.2, c, SIDES);
      B.box(X.struct, x0 - 0.1, y + 2.7, z0 - 0.1, x0 + 3.3, y + 2.9, z0 + 4.3, X.col(0x8f8b85), SIDES | TOP);
      B.box(X.struct, x0 + 1, y, z0 + 4.2, x0 + 2.1, y + 2.1, z0 + 4.24, X.col(0x5a6068), FRONT);
      X.box(x0, y, z0, x0 + 3.2, y + 2.9, z0 + 4.2);
    }
  }
  // water tank on a steel stand
  if (o && o.tank) {
    const pos = tryPlace(2.8, 2.8);
    if (pos) {
      const [x0, z0] = pos;
      const st = X.col(0x5d646b);
      for (const [lx, lz] of [[0.2, 0.2], [2.4, 0.2], [0.2, 2.4], [2.4, 2.4]]) B.box(X.metal, x0 + lx, y, z0 + lz, x0 + lx + 0.18, y + 1.6, z0 + lz + 0.18, st, SIDES);
      B.box(X.metal, x0, y + 1.6, z0, x0 + 2.8, y + 1.75, z0 + 2.8, st, SIDES | TOP | BOTTOM);
      const tc = X.col(rng.pick([0xd9dcd8, 0x9ab4c4, 0xe7e1cf]));
      B.cyl(X.struct, x0 + 1.4, z0 + 1.4, 1.25, y + 1.75, y + 3.9, 14, tc, 1);
      X.box(x0, y, z0, x0 + 2.8, y + 3.9, z0 + 2.8);
    }
  }
  // AC condensers
  const nAc = Math.min(14, Math.round(area / (o && o.dense ? 25 : 55)));
  const ac = X.col(0xd3d2cd);
  const fan = X.col(0x3a3d40);
  for (let i = 0; i < nAc; i++) {
    const pos = tryPlace(1.1, 0.75);
    if (!pos) continue;
    const [x0, z0] = pos;
    B.box(X.struct, x0, y, z0, x0 + 1.1, y + 0.85, z0 + 0.75, ac, SIDES | TOP);
    B.floorQuad(X.struct, x0 + 0.2, z0 + 0.12, x0 + 0.9, z0 + 0.63, y + 0.86, fan);
  }
  // equipment box / elevator machine room
  if (area > 300 && rng.chance(0.6)) {
    const w = rng.range(4, 7);
    const d = rng.range(3, 5);
    const pos = tryPlace(w, d);
    if (pos) {
      const [x0, z0] = pos;
      B.box(X.struct, x0, y, z0, x0 + w, y + 3.2, z0 + d, X.col(0xb9b5ad), SIDES | TOP);
      X.box(x0, y, z0, x0 + w, y + 3.2, z0 + d);
      // louvres
      B.box(X.struct, x0 + 0.5, y + 1, z0 + d, x0 + w - 0.5, y + 2.4, z0 + d + 0.05, X.col(0x6c6f73), FRONT);
    }
  }
  // antennas
  const nAnt = rng.irange(0, area > 200 ? 3 : 1);
  for (let i = 0; i < nAnt; i++) {
    const pos = tryPlace(0.3, 0.3);
    if (!pos) continue;
    const h = rng.range(2.5, 7);
    const st = X.col(0x8d939a);
    B.box(X.metal, pos[0] + 0.1, y, pos[1] + 0.1, pos[0] + 0.18, y + h, pos[1] + 0.18, st, SIDES | TOP);
    if (rng.chance(0.6)) B.box(X.metal, pos[0] - 0.6, y + h * 0.8, pos[1] + 0.12, pos[0] + 0.9, y + h * 0.8 + 0.05, pos[1] + 0.16, st, SIDES | TOP | BOTTOM);
  }
  // solar panels
  if (o && o.solar) {
    const pos = tryPlace(Math.min(W - 3, 8), Math.min(D - 3, 4));
    if (pos) {
      const pw = Math.min(W - 3, 8);
      const pd = Math.min(D - 3, 4);
      const pc = X.col(0x1d2a3f);
      for (let r = 0; r < 2; r++) {
        const z0 = pos[1] + r * (pd / 2);
        B.quad(X.metal, pos[0], y + 0.3, z0 + pd / 2 - 0.2, pos[0] + pw, y + 0.3, z0 + pd / 2 - 0.2, pos[0] + pw, y + 0.9, z0, pos[0], y + 0.9, z0, 0, 0, 1, 0, 1, 1, 0, 1, pc);
      }
    }
  }
}

/** rooftop billboard facing the street (front) on a steel frame */
function roofBillboard(X, p, rng, lit) {
  const B = X.B;
  const W = p.x1 - p.x0;
  const bw = Math.min(W - 1.5, rng.range(6, 11));
  if (bw < 4) return;
  const bh = bw * 0.5;
  const cx = p.x0 + W * 0.5 + rng.range(-1, 1) * (W - bw) * 0.3;
  const z = p.z1 - rng.range(1.2, 2.5);
  const y0 = p.y1 + (p.parapet || 0) + 0.8;
  const st = X.col(0x4c5258);
  for (let k = 0; k < 3; k++) {
    const x = cx - bw / 2 + 0.4 + (k * (bw - 0.8)) / 2;
    B.box(X.metal, x - 0.1, p.y1, z - 1.3, x + 0.1, y0 + bh * 0.9, z - 1.1, st, SIDES);
    B.quad(X.metal, x - 0.06, p.y1, z - 0.05, x + 0.06, p.y1, z - 0.05, x + 0.06, y0 + bh * 0.6, z - 1.2, x - 0.06, y0 + bh * 0.6, z - 1.2, 0, 0, 1, 0, 1, 1, 0, 1, st);
  }
  B.box(X.metal, cx - bw / 2 - 0.1, y0 - 0.1, z - 0.35, cx + bw / 2 + 0.1, y0 + bh + 0.1, z - 0.05, X.col(0x2f3337), SIDES | TOP | BOTTOM);
  const slot = X.atlas.b[rng.irange(0, X.atlas.b.length - 1)];
  B.sign(X.sign, cx - bw / 2, cx + bw / 2, y0, y0 + bh, z, slot.uv, X.grey(1));
  // lamp arms (lit at night via the sign material)
  if (lit !== false) {
    for (let k = 0; k < 3; k++) {
      const x = cx - bw / 2 + ((k + 0.5) * bw) / 3;
      B.box(X.metal, x - 0.04, y0 + bh + 0.05, z, x + 0.04, y0 + bh + 0.1, z + 0.8, st, SIDES | TOP);
      B.box(X.neon, x - 0.25, y0 + bh - 0.02, z + 0.7, x + 0.25, y0 + bh + 0.08, z + 0.9, X.grey(1), SIDES | BOTTOM);
    }
  }
  X.box(cx - bw / 2, y0 - 0.1, z - 1.3, cx + bw / 2, y0 + bh + 0.1, z - 0.05);
}

// atlas uv for a whole utility cell
function ucell(X, i) {
  return X.atlas.u[i].uv;
}

/** small emissive box using a utility colour cell (neon bucket) */
function glowBox(X, x0, y0, z0, x1, y1, z1, cell, faces) {
  const uv = ucell(X, cell);
  const B = X.B;
  const b = X.neon;
  const f = faces === undefined ? SIDES | TOP | BOTTOM : faces;
  const um = (uv.u0 + uv.u1) * 0.5;
  const vm = (uv.v0 + uv.v1) * 0.5;
  // all vertices sample the cell centre (solid colour)
  const g = X.grey(1);
  if (f & FRONT) B.quad(b, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, um, vm, um, vm, um, vm, um, vm, g);
  if (f & BACK) B.quad(b, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, um, vm, um, vm, um, vm, um, vm, g);
  if (f & RIGHT) B.quad(b, x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, um, vm, um, vm, um, vm, um, vm, g);
  if (f & LEFT) B.quad(b, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, um, vm, um, vm, um, vm, um, vm, g);
  if (f & TOP) B.quad(b, x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, um, vm, um, vm, um, vm, um, vm, g);
  if (f & BOTTOM) B.quad(b, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, um, vm, um, vm, um, vm, um, vm, g);
}

/** solid-colour emissive box on the dimmer sign material */
function litBox(X, x0, y0, z0, x1, y1, z1, cell, faces) {
  const save = X.neon;
  X.neon = X.sign;
  glowBox(X, x0, y0, z0, x1, y1, z1, cell, faces);
  X.neon = save;
}

// ------------------------------------------------------------------------------------------------
// typologies
// ------------------------------------------------------------------------------------------------

function tower(X, b, rng) {
  const B = X.B;
  const pod = b.parts[0];
  const g = b.groundH || 5;
  // podium
  const sf = streetFaces(X, pod);
  walls(X, pod, SIDES, 0x8f8a82, { baseFaces: (BACK | LEFT | RIGHT) & ~sf });
  sideShops(X, pod, sf, g, { awning: false });
  const W = pod.x1 - pod.x0;
  const lw = Math.min(14, W * 0.35);
  const cx = b.door.x;
  const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
  const leftW = cx - lw / 2 - 0.6 - pod.x0;
  const rightW = pod.x1 - (cx + lw / 2 + 0.6);
  if (leftW > 3) shopFront(X, pod, pod.x0, pod.x0 + leftW, g - 0.6, { awning: false, fillTo: g });
  else if (leftW > 0) B.box(X.struct, pod.x0, pod.y0, pod.z1 - 0.3, pod.x0 + leftW + 0.6, g, pod.z1, X.col(0x8f8a82), FRONT);
  if (rightW > 3) shopFront(X, pod, pod.x1 - rightW, pod.x1, g - 0.6, { awning: false, fillTo: g });
  else if (rightW > 0) B.box(X.struct, pod.x1 - rightW - 0.6, pod.y0, pod.z1 - 0.3, pod.x1, g, pod.z1, X.col(0x8f8a82), FRONT);
  B.box(X.struct, cx - lw / 2 - 0.6, g - 0.6, pod.z1 - 0.3, cx + lw / 2 + 0.6, g, pod.z1, X.col(0x8f8a82), FRONT | BOTTOM);
  lobby(X, pod, cx, lw, g - 0.6, poiSlot !== undefined ? poiSlot : X.atlas.pickH(rng, 'office'));
  // podium roof: terrace with clutter
  flatRoof(X, pod);
  // shafts / tiers
  let top = null;
  for (let i = 1; i < b.parts.length; i++) {
    const p = b.parts[i];
    if (p.kind === 'crown') continue;
    walls(X, p);
    if (p.parapet > 0) flatRoof(X, p);
    else {
      B.floorQuad(X.struct, p.x0, p.z0, p.x1, p.z1, p.y1, X.col(p.roofCol));
      X.box(p.x0, p.y0, p.z0, p.x1, p.y1, p.z1);
    }
    top = p;
  }
  if (top) {
    // lit band at the top of the shaft (crown lighting) + spandrel fins
    const crown = b.parts[b.parts.length - 1];
    const cc = X.col(0x2f363d);
    const cH = crown.y1 - crown.y0;
    if (b.p.crown === 0) {
      // helipad deck
      B.box(X.struct, crown.x0, crown.y0, crown.z0, crown.x1, crown.y1, crown.z1, cc, SIDES | TOP);
      const s = Math.min(crown.x1 - crown.x0, crown.z1 - crown.z0) - 1.5;
      const hx = (crown.x0 + crown.x1) * 0.5;
      const hz = (crown.z0 + crown.z1) * 0.5;
      ceilingQuadUp(B, X.sign, hx - s / 2, hx + s / 2, hz - s / 2, hz + s / 2, crown.y1 + 0.02, ucell(X, U.helipad), X.grey(1));
      glowBox(X, crown.x0, crown.y1, crown.z0, crown.x1, crown.y1 + 0.12, crown.z0 + 0.12, U.amber);
      glowBox(X, crown.x0, crown.y1, crown.z1 - 0.12, crown.x1, crown.y1 + 0.12, crown.z1, U.amber);
      X.box(crown.x0, crown.y0, crown.z0, crown.x1, crown.y1, crown.z1);
    } else {
      // screen walls hiding the plant, with a glowing band
      const t = 0.3;
      B.box(X.struct, crown.x0, crown.y0, crown.z0, crown.x1, crown.y1, crown.z1, cc, SIDES);
      B.floorQuad(X.struct, crown.x0 + t, crown.z0 + t, crown.x1 - t, crown.z1 - t, crown.y0 + 0.05, X.col(0x5c5f62));
      const band = rng.pick([U.white, U.cyan, U.warm, U.pink]);
      glowBox(X, crown.x0 - 0.05, crown.y1 - Math.min(1.2, cH * 0.25), crown.z0 - 0.05, crown.x1 + 0.05, crown.y1 - Math.min(1.2, cH * 0.25) + 0.35, crown.z1 + 0.05, band, SIDES);
      // inner faces
      B.panelZ(X.struct, crown.x0 + t, crown.x1 - t, crown.y0, crown.y1, crown.z1 - t, 0, 0, 1, 1, cc, true);
      B.panelZ(X.struct, crown.x0 + t, crown.x1 - t, crown.y0, crown.y1, crown.z0 + t, 0, 0, 1, 1, cc, false);
      B.panelX(X.struct, crown.z0 + t, crown.z1 - t, crown.y0, crown.y1, crown.x1 - t, 0, 0, 1, 1, cc, true);
      B.panelX(X.struct, crown.z0 + t, crown.z1 - t, crown.y0, crown.y1, crown.x0 + t, 0, 0, 1, 1, cc, false);
      B.box(X.struct, crown.x0, crown.y1, crown.z0, crown.x1, crown.y1 + 0.12, crown.z1, X.col(0x8a9096), TOP);
      X.box(crown.x0, crown.y0, crown.z0, crown.x1, crown.y0 + 0.05, crown.z1);
      X.box(crown.x0, crown.y0, crown.z0, crown.x1, crown.y1, crown.z0 + t);
      X.box(crown.x0, crown.y0, crown.z1 - t, crown.x1, crown.y1, crown.z1);
      X.box(crown.x0, crown.y0, crown.z0 + t, crown.x0 + t, crown.y1, crown.z1 - t);
      X.box(crown.x1 - t, crown.y0, crown.z0 + t, crown.x1, crown.y1, crown.z1 - t);
      // plant inside the screen
      roofClutter(X, { x0: crown.x0 + t, z0: crown.z0 + t, x1: crown.x1 - t, z1: crown.z1 - t, y1: crown.y0 + 0.05 }, rng, { dense: true, noStair: false });
      if (b.p.spireH > 0) {
        const sx = (crown.x0 + crown.x1) * 0.5;
        const sz = (crown.z0 + crown.z1) * 0.5;
        const sh = b.p.spireH;
        const st = X.col(0xb8c0c6);
        B.cyl(X.metal, sx, sz, b.p.crown === 1 ? 0.9 : 0.35, crown.y0, crown.y1 + sh * 0.35, 10, st, 1);
        B.cyl(X.metal, sx, sz, b.p.crown === 1 ? 0.45 : 0.18, crown.y1 + sh * 0.35, crown.y1 + sh, 8, st, 1);
      }
    }
    // tower name sign high on the front of the shaft
    const shaft = b.parts[1];
    if (shaft && rng.chance(0.75)) {
      const slot = b.poi && poiSlot !== undefined ? X.atlas.h[poiSlot] : X.atlas.h[X.atlas.pickH(rng, 'office')];
      const sw = Math.min(shaft.x1 - shaft.x0 - 2, 14);
      const sx = (shaft.x0 + shaft.x1) * 0.5;
      const sy = top.y1 - 2.6;
      B.sign(X.neon, sx - sw / 2, sx + sw / 2, sy - sw / 4, sy, top.z1 + 0.08, slot.uv, X.grey(1));
    }
  }
  // corner fins on glass towers (vertical structure reads at distance)
  if (b.p.glass) {
    const s = b.parts[1];
    const fc = X.col(0xc3c9cd);
    for (const [x, z] of [[s.x0, s.z1], [s.x1, s.z1], [s.x0, s.z0], [s.x1, s.z0]]) {
      B.box(X.struct, x - 0.22, s.y0, z - 0.22, x + 0.22, s.y1 + 0.3, z + 0.22, fc, SIDES | TOP);
    }
  }
}

function ceilingQuadUp(B, bucket, x0, x1, z0, z1, y, uv, col) {
  B.quad(bucket, x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0, uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1, col);
}

function office(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const g = b.groundH || 4.5;
  const sf = streetFaces(X, p);
  walls(X, p, SIDES, 0x8c877e, { baseFaces: (BACK | LEFT | RIGHT) & ~sf });
  sideShops(X, p, sf, g, { awning: rng.chance(0.3) });
  const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
  const W = p.x1 - p.x0;
  if (b.p.shops && W > 12) {
    const lw = Math.min(8, W * 0.3);
    const cx = p.x0 + W * (rng.chance(0.5) ? 0.25 : 0.75);
    const l0 = cx - lw / 2 - 0.3;
    const r0 = cx + lw / 2 + 0.3;
    if (l0 - p.x0 > 3) shopFront(X, p, p.x0, l0, g - 0.5, { awning: rng.chance(0.4), fillTo: g, poiSlot });
    else B.box(X.struct, p.x0, p.y0, p.z1 - 0.3, l0, g, p.z1, X.col(0x8c877e), FRONT);
    if (p.x1 - r0 > 3) shopFront(X, p, r0, p.x1, g - 0.5, { awning: rng.chance(0.4), fillTo: g });
    else B.box(X.struct, r0, p.y0, p.z1 - 0.3, p.x1, g, p.z1, X.col(0x8c877e), FRONT);
    B.box(X.struct, l0, g - 0.5, p.z1 - 0.3, r0, g, p.z1, X.col(0x8c877e), FRONT | BOTTOM);
    lobby(X, p, cx, lw, g - 0.5, X.atlas.pickH(rng, 'office'));
    b.door.x = cx;
  } else {
    const lw = Math.min(10, W * 0.45);
    const cx = (p.x0 + p.x1) * 0.5;
    B.box(X.struct, p.x0, p.y0, p.z1 - 0.3, cx - lw / 2, g, p.z1, X.col(0x8c877e), FRONT);
    B.box(X.struct, cx + lw / 2, p.y0, p.z1 - 0.3, p.x1, g, p.z1, X.col(0x8c877e), FRONT);
    lobby(X, p, cx, lw, g, poiSlot !== undefined ? poiSlot : X.atlas.pickH(rng, 'office'));
    b.door.x = cx;
  }
  flatRoof(X, p);
  if (b.parts[1]) {
    const t = b.parts[1];
    walls(X, t);
    flatRoof(X, t);
    roofClutter(X, t, rng, { tank: rng.chance(0.3) });
    roofClutter(X, p, rng, { reserve: [t.x0, t.z0, t.x1, t.z1], noStair: true });
  } else {
    roofClutter(X, p, rng, { tank: rng.chance(0.4) });
    if (X.dense && rng.chance(0.35)) roofBillboard(X, p, rng);
  }
  // company sign on the parapet (front)
  if (rng.chance(0.6)) {
    const slot = X.atlas.h[X.atlas.pickH(rng, 'office')];
    const sw = Math.min(W - 2, 10);
    const top = (b.parts[1] || p).y1;
    B.sign(X.sign, (p.x0 + p.x1) / 2 - sw / 2, (p.x0 + p.x1) / 2 + sw / 2, p.y1 - 2.2, p.y1 - 2.2 + sw / 4, p.z1 + 0.06, slot.uv, X.grey(1));
    void top;
  }
}

function zakkyo(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const g = b.groundH || 4;
  const sf = streetFaces(X, p);
  // only true party walls (a row neighbour or a built-up neighbouring lot right against the side)
  // are plain; a side open to a street, a crossing, a plaza or a gap shows the facade
  const pc = partyCover(X, b, p);
  const party = pc.f & ~sf;
  walls(X, p, SIDES & ~party, 0x7a756e, { baseFaces: BACK & ~sf });
  const sideCol = X.col(p.wall);
  // party walls: plain as high as the neighbour covers them, the facade above (`b.blank`: the
  // faces plain all the way up)
  b.blank = 0;
  for (let k = 0; k < 2; k++) {
    const face = k ? RIGHT : LEFT;
    if (!(party & face)) continue;
    const top = pc.h[k];
    B.box(X.struct, p.x0, p.y0, p.z0, p.x1, top, p.z1, sideCol, face);
    if (top < p.y1 - 0.5) walls(X, Object.assign({}, p, { y0: top }), face, 0x7a756e);
    else b.blank |= face;
  }
  sideShops(X, p, sf, g, { neon: b.p.neon && rng.chance(0.5), units: 1 });
  const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
  shopFront(X, p, p.x0, p.x1, g - 0.2, { neon: b.p.neon && rng.chance(0.5), awning: !b.p.neon && rng.chance(0.4), poiSlot, units: p.x1 - p.x0 > 9 ? 2 : 1, fillTo: g });
  const M = X.metrics(p.fac);
  const floors = Math.round((p.y1 - g) / M.floor);
  // per-floor tenant boards on the spandrels
  if (b.p.floorSigns) {
    const W = p.x1 - p.x0;
    for (let f = 0; f < floors; f++) {
      if (!rng.chance(0.75)) continue;
      const y0 = g + f * M.floor + 0.05;
      const sh = Math.min(0.85, M.floor * 0.26);
      const sw = Math.min(W - 1.2, sh * 4.4);
      const slot = X.atlas.h[X.atlas.pickH(rng, b.p.neon && rng.chance(0.6) ? 'neon' : 'box')];
      const sx = p.x0 + W * 0.5 + rng.range(-1, 1) * (W - sw) * 0.3;
      B.box(X.struct, sx - sw / 2 - 0.05, y0 - 0.05, p.z1, sx + sw / 2 + 0.05, y0 + sh + 0.05, p.z1 + 0.12, X.col(0x24272b), FRONT | TOP | BOTTOM | LEFT | RIGHT);
      B.sign(slot.neon ? X.neon : X.sign, sx - sw / 2, sx + sw / 2, y0, y0 + sh, p.z1 + 0.13, slot.uv, X.grey(1));
    }
  }
  // vertical sign tower at one front corner
  if (b.p.vsign) {
    const left = rng.chance(0.5);
    const vw = 1.0;
    const vx = left ? p.x0 + 0.2 : p.x1 - 0.2 - vw;
    const y0 = g + 0.4;
    const y1 = Math.min(p.y1 + 1.5, y0 + Math.max(4, floors * M.floor * rng.range(0.6, 0.95)));
    const z0 = p.z1;
    const z1 = p.z1 + 1.1;
    B.box(X.struct, vx, y0, z0, vx + vw, y1, z1, X.col(0x1c1e22), FRONT | TOP | BOTTOM | LEFT | RIGHT);
    const segH = 4.2;
    const nSeg = Math.max(1, Math.floor((y1 - y0 - 0.2) / segH));
    const sh = (y1 - y0 - 0.2) / nSeg;
    for (let s = 0; s < nSeg; s++) {
      const neon = b.p.neon ? rng.chance(0.75) : rng.chance(0.3);
      const slot = X.atlas.v[X.atlas.pickV(rng, neon)];
      const ys = y0 + 0.1 + s * sh;
      const bk = slot.neon ? X.neon : X.sign;
      // both side faces + front
      B.sign(bk, z0 + 0.05, z1 - 0.05, ys + 0.05, ys + sh - 0.05, vx - 0.01, slot.uv, X.grey(1), 'x', true);
      B.sign(bk, z0 + 0.05, z1 - 0.05, ys + 0.05, ys + sh - 0.05, vx + vw + 0.01, slot.uv, X.grey(1), 'x', false);
      B.sign(bk, vx + 0.1, vx + vw - 0.1, ys + 0.05, ys + sh - 0.05, z1 + 0.01, slot.uv, X.grey(1));
    }
    if (b.p.neon) {
      // neon outline tubes
      const tube = rng.pick([U.pink, U.cyan, U.amber, U.green]);
      glowBox(X, vx - 0.04, y0, z1 - 0.04, vx + 0.04, y1, z1 + 0.04, tube);
      glowBox(X, vx + vw - 0.04, y0, z1 - 0.04, vx + vw + 0.04, y1, z1 + 0.04, tube);
    }
  }
  // neon strip along the parapet in the entertainment district
  if (b.p.neon && rng.chance(0.6)) {
    const tube = rng.pick([U.pink, U.cyan, U.amber, U.green, U.red]);
    glowBox(X, p.x0, p.y1 - 0.4, p.z1 + 0.02, p.x1, p.y1 - 0.3, p.z1 + 0.12, tube);
  }
  flatRoof(X, p);
  const dense = X.dense || b.p.neon;
  if (dense && rng.chance(0.5) && p.x1 - p.x0 > 6) roofBillboard(X, p, rng);
  else roofClutter(X, p, rng, { tank: rng.chance(0.6), noStair: rng.chance(0.4) });
  // external fire-escape stair at the back
  if (b.p.stairs) fireEscape(X, p, rng, g, M.floor);
  // AC units hanging on the side / back walls
  wallACs(X, p, rng, g, M.floor);
}

function fireEscape(X, p, rng, g, fh) {
  const B = X.B;
  const st = X.col(0x5b6168);
  const z = p.z0;
  const x0 = p.x0 + 0.4;
  const x1 = Math.min(p.x1 - 0.4, x0 + 3.2);
  for (let y = g; y < p.y1 - 0.5; y += fh) {
    B.box(X.metal, x0, y - 0.12, z - 1.3, x1, y, z, st, SIDES | TOP | BOTTOM);
    // rail
    B.box(X.metal, x0, y, z - 1.32, x1, y + 1.05, z - 1.26, st, FRONT | BACK);
    B.box(X.metal, x0, y + 0.95, z - 1.32, x1, y + 1.05, z - 1.26, st, TOP);
    // flight
    B.quad(X.metal, x0 + 0.1, y - fh, z - 1.25, x0 + 0.1, y - fh, z - 0.3, x1 - 0.1, y, z - 0.3, x1 - 0.1, y, z - 1.25, 0, 0, 1, 0, 1, 1, 0, 1, st);
  }
}

function wallACs(X, p, rng, g, fh) {
  const B = X.B;
  const c = X.col(0xd8d7d2);
  const n = rng.irange(1, 5);
  for (let i = 0; i < n; i++) {
    const y = g + rng.irange(0, Math.max(0, Math.floor((p.y1 - g) / fh) - 1)) * fh + 0.3;
    const x = rng.range(p.x0 + 0.8, p.x1 - 1.6);
    B.box(X.struct, x, y, p.z0 - 0.35, x + 0.85, y + 0.65, p.z0, c, SIDES | TOP | BOTTOM);
  }
}

function apartment(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const g = b.groundH || 3.4;
  const sf = b.p.shops ? streetFaces(X, p) : 0;
  walls(X, p, SIDES, 0x7f7a73, { baseFaces: (BACK | LEFT | RIGHT) & ~sf });
  sideShops(X, p, sf, g, { awning: rng.chance(0.5) });
  const M = X.metrics(p.fac);
  const W = p.x1 - p.x0;
  const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
  // ground floor: entrance lobby + (shops or pilotis bike parking)
  const cx = p.x0 + W * (b.type === 'resort' ? 0.5 : rng.chance(0.5) ? 0.3 : 0.7);
  const lw = Math.min(b.type === 'resort' ? 12 : 4.5, W * 0.4);
  if (b.p.shops && W > 14) {
    const l0 = cx - lw / 2 - 0.3;
    const r0 = cx + lw / 2 + 0.3;
    if (l0 - p.x0 > 3) shopFront(X, p, p.x0, l0, g, { awning: rng.chance(0.5) });
    else B.box(X.struct, p.x0, p.y0, p.z1 - 0.3, l0, g, p.z1, X.col(0x8a857d), FRONT);
    if (p.x1 - r0 > 3) shopFront(X, p, r0, p.x1, g, { awning: rng.chance(0.5) });
    else B.box(X.struct, r0, p.y0, p.z1 - 0.3, p.x1, g, p.z1, X.col(0x8a857d), FRONT);
  } else {
    B.box(X.struct, p.x0, p.y0, p.z1 - 0.3, cx - lw / 2, g, p.z1, X.col(0xa49e94), FRONT);
    B.box(X.struct, cx + lw / 2, p.y0, p.z1 - 0.3, p.x1, g, p.z1, X.col(0xa49e94), FRONT);
    // small windows / vents on the ground floor wall
    for (let x = p.x0 + 1.5; x < p.x1 - 1.5; x += 3.2) {
      if (Math.abs(x - cx) < lw / 2 + 1) continue;
      B.box(X.struct, x, 1.2, p.z1, x + 1.2, 2.2, p.z1 + 0.04, X.col(0x39424a), FRONT);
    }
  }
  lobby(X, p, cx, lw, Math.min(g, 3.2), poiSlot !== undefined ? poiSlot : b.type === 'resort' ? X.atlas.pickH(rng, 'neon') : -1);
  b.door.x = cx;
  // balconies across the front
  if (b.p.balconies) balconies(X, p, g, M.floor, M.bay, rng, b.type === 'resort');
  flatRoof(X, p);
  roofClutter(X, p, rng, { tank: rng.chance(0.55), solar: rng.chance(0.2) });
  if (b.type === 'resort' || b.poi) {
    // big rooftop name
    const slot = poiSlot !== undefined ? X.atlas.h[poiSlot] : X.atlas.h[X.atlas.pickH(rng, 'neon')];
    const sw = Math.min(W - 2, 16);
    const y0 = p.y1 + p.parapet + 0.3;
    B.box(X.metal, (p.x0 + p.x1) / 2 - sw / 2, p.y1, p.z1 - 1.0, (p.x0 + p.x1) / 2 + sw / 2, y0, p.z1 - 0.8, X.col(0x3a3f44), SIDES);
    B.sign(X.neon, (p.x0 + p.x1) / 2 - sw / 2, (p.x0 + p.x1) / 2 + sw / 2, y0, y0 + sw / 4, p.z1 - 0.79, slot.uv, X.grey(1));
  }
  if (b.p.pool) {
    // pool deck at the front (resort)
    const pz0 = p.z1 + 2.5;
    const pz1 = Math.min(p.z1 + 5.5, X.lot.d / 2 - 0.6);
    if (pz1 - pz0 > 1.5) {
      B.box(X.struct, p.x0 + 3, -0.2, pz0 - 0.4, p.x1 - 3, 0.12, pz1 + 0.4, X.col(0xe8e2d4), SIDES | TOP);
      ceilingQuadUp(B, X.glass, p.x0 + 3.4, p.x1 - 3.4, pz0, pz1, 0.14, ucell(X, U.water), X.grey(1));
    }
  }
  // core (stairs / lift) at the back
  for (let i = 1; i < b.parts.length; i++) {
    const c = b.parts[i];
    B.box(X.struct, c.x0, c.y0, c.z0, c.x1, c.y1, c.z1, X.col(c.wall), BACK | LEFT | RIGHT);
    flatRoof(X, Object.assign({}, c, { parapet: 0.4, roofCol: 0x8a8781 }));
    // slit windows
    for (let y = g + 1; y < c.y1 - 2; y += M.floor) B.box(X.struct, (c.x0 + c.x1) / 2 - 0.3, y, c.z0 - 0.03, (c.x0 + c.x1) / 2 + 0.3, y + 1.3, c.z0, X.col(0x33393f), BACK);
  }
}

function balconies(X, p, g, fh, bay, rng, resort) {
  const B = X.B;
  const slab = X.col(0xd9d4ca);
  const rail = X.col(resort ? 0xf4f2ec : rng.pick([0xe8e4dc, 0xcfc9bd, 0x9fa6ab, 0x6d747a]));
  const dep = resort ? 1.6 : 1.15;
  const z = p.z1;
  const W = p.x1 - p.x0;
  const unit = Math.max(2, Math.round(2 * bay)) ;
  const glass = rng.chance(0.4);
  for (let y = g; y < p.y1 - 0.5; y += fh) {
    B.box(X.struct, p.x0 + 0.15, y - 0.16, z, p.x1 - 0.15, y + 0.04, z + dep, slab, FRONT | TOP | BOTTOM | LEFT | RIGHT);
    // parapet panel
    if (glass) {
      B.box(X.struct, p.x0 + 0.15, y + 0.04, z + dep - 0.06, p.x1 - 0.15, y + 0.12, z + dep, rail, FRONT | TOP);
      B.box(X.struct, p.x0 + 0.15, y + 0.98, z + dep - 0.06, p.x1 - 0.15, y + 1.06, z + dep, rail, FRONT | TOP | BOTTOM);
      B.box(X.struct, p.x0 + 0.15, y + 0.12, z + dep - 0.04, p.x1 - 0.15, y + 0.98, z + dep - 0.02, X.col(0x7e98a8), FRONT);
    } else {
      B.box(X.struct, p.x0 + 0.15, y + 0.04, z + dep - 0.1, p.x1 - 0.15, y + 1.05, z + dep, rail, FRONT | TOP | BACK | LEFT | RIGHT);
    }
    // dividers
    if (!X.lite) for (let x = p.x0 + unit; x < p.x1 - 0.5; x += unit) B.box(X.struct, x - 0.04, y + 0.04, z, x + 0.04, y + fh - 0.25, z + dep - 0.1, X.col(0xe9e5dd), LEFT | RIGHT);
    // laundry / futons now and then (rng drawn either way so the layout stays the same)
    if (rng.chance(0.25) && !X.lite) {
      const lx = p.x0 + rng.range(0.5, W - 2.5);
      B.box(X.struct, lx, y + 1.05, z + dep - 0.06, lx + rng.range(1, 2), y + 1.7, z + dep - 0.02, X.col(rng.pick([0xf4f1e8, 0x9cc3e0, 0xf0b8c0, 0xe8d58a])), FRONT | BACK);
    }
  }
  X.box(p.x0, g - 0.16, z, p.x1, Math.min(p.y1, g + 1.05), z + dep);
}

function danchi(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  walls(X, p);
  const M = X.metrics(p.fac);
  balconies(X, p, M.floor, M.floor, M.bay, rng, false);
  flatRoof(X, p);
  roofClutter(X, p, rng, { tank: true, noStair: true });
  // stair towers on the back
  const W = p.x1 - p.x0;
  const n = Math.max(2, Math.round(W / 16));
  for (let i = 0; i < n; i++) {
    const x = p.x0 + ((i + 0.5) * W) / n;
    B.box(X.struct, x - 1.4, p.y0, p.z0 - 2.4, x + 1.4, p.y1 + 1.2, p.z0, X.col(0xd8d1c3), BACK | LEFT | RIGHT | TOP);
    X.box(x - 1.4, p.y0, p.z0 - 2.4, x + 1.4, p.y1 + 1.2, p.z0);
  }
  // big block number on the gable end
  const slot = X.atlas.h[74 + ((b.p.number || 0) % 6)];
  const sz = Math.min(p.z1 - p.z0 - 2, 7);
  const zc = (p.z0 + p.z1) / 2;
  B.sign(X.sign, zc - sz / 2, zc + sz / 2, p.y1 - 3.2, p.y1 - 3.2 + sz / 4, p.x1 + 0.03, slot.uv, X.grey(1), 'x', false);
}

function shophouse(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const g = b.groundH || 3.4;
  const sf = streetFaces(X, p);
  walls(X, p, SIDES, 0x8f8a82, { baseFaces: (BACK | LEFT | RIGHT) & ~sf });
  sideShops(X, p, sf, g, { awning: b.p.awning });
  const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
  const style = b.style === 'fishing' || b.style === 'rural' || b.style === 'village' ? (rng.chance(0.5) ? 'enamel' : 'box') : 'box';
  shopFront(X, p, p.x0, p.x1, g - 0.15, { awning: b.p.awning, poiSlot, signStyle: style, units: 1, fillTo: g });
  if (p.roof === 'gable' || p.roof === 'hip') pitchedRoof(X, p);
  else {
    flatRoof(X, p);
    if (X.dense && rng.chance(0.25)) roofBillboard(X, p, rng);
    else roofClutter(X, p, rng, { tank: rng.chance(0.4) });
  }
  // second floor small balcony / AC
  if (p.y1 > g + 2) wallACs(X, p, rng, g, 2.8);
}

function machiya(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const g = b.groundH || 3;
  walls(X, p);
  // dark plinth
  B.box(X.struct, p.x0 - 0.02, p.y0, p.z0 - 0.02, p.x1 + 0.02, 0.35, p.z1 + 0.02, X.col(0x3c3a38), SIDES);
  // hisashi (pent eave) between floors on the front
  const ec = X.col(p.roofCol);
  B.quad(X.tile, p.x0 - 0.1, g - 0.15, p.z1 + 0.95, p.x1 + 0.1, g - 0.15, p.z1 + 0.95, p.x1 + 0.1, g + 0.45, p.z1, p.x0 - 0.1, g + 0.45, p.z1, 0, 0, 2, 0, 2, 0.5, 0, 0.5, ec);
  B.quad(X.struct, p.x0 - 0.1, g - 0.2, p.z1 + 0.95, p.x0 - 0.1, g - 0.2, p.z1, p.x1 + 0.1, g - 0.2, p.z1, p.x1 + 0.1, g - 0.2, p.z1 + 0.95, 0, 0, 1, 0, 1, 1, 0, 1, X.col(0x3d2a1c));
  // shop sign / noren / lantern
  const W = p.x1 - p.x0;
  const dx = p.x0 + W * 0.5;
  if (b.p.shop || b.poi) {
    const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
    const slot = poiSlot !== undefined ? X.atlas.h[poiSlot] : X.atlas.h[X.atlas.pickH(rng, 'wood')];
    const sw = Math.min(W - 1, 3.6);
    B.box(X.struct, dx - sw / 2 - 0.08, g + 0.55, p.z1, dx + sw / 2 + 0.08, g + 0.55 + sw / 4 + 0.16, p.z1 + 0.1, X.col(0x24170e), SIDES | TOP | BOTTOM);
    B.sign(X.sign, dx - sw / 2, dx + sw / 2, g + 0.63, g + 0.63 + sw / 4, p.z1 + 0.11, slot.uv, X.grey(1));
  }
  if (b.p.noren) {
    const nw = Math.min(W - 1, 2.2);
    B.sign(X.sign, dx - nw / 2, dx + nw / 2, g - 1.35, g - 0.2, p.z1 + 0.25, ucell(X, U.noren), X.grey(1));
  }
  if (b.p.lantern) {
    const lx = p.x0 + 0.6;
    B.box(X.struct, lx - 0.02, g - 0.6, p.z1 + 0.1, lx + 0.02, g - 0.2, p.z1 + 0.5, X.col(0x222222), SIDES);
    B.cyl(X.neon, lx, p.z1 + 0.5, 0.24, g - 1.3, g - 0.6, 10, X.grey(1), 3);
  }
  pitchedRoof(X, p, { endCol: 0x5a4330 });
  void rng;
}

function kura(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  B.box(X.struct, p.x0, p.y0, p.z0, p.x1, p.y1, p.z1, X.col(0xf1ede4), SIDES);
  // namako-kabe base (dark grey with light grid)
  B.box(X.struct, p.x0 - 0.03, p.y0, p.z0 - 0.03, p.x1 + 0.03, 1.4, p.z1 + 0.03, X.col(0x4a4d52), SIDES);
  // heavy door
  const dx = (p.x0 + p.x1) / 2;
  B.box(X.struct, dx - 0.8, 0, p.z1, dx + 0.8, 2.3, p.z1 + 0.15, X.col(0x3d3f42), SIDES | TOP);
  pitchedRoof(X, p, { endCol: 0xf1ede4 });
  void rng;
}

function ryokan(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  walls(X, p);
  B.box(X.struct, p.x0 - 0.02, p.y0, p.z0 - 0.02, p.x1 + 0.02, 0.45, p.z1 + 0.02, X.col(0x4a4540), SIDES);
  // engawa / pent eave on the ground floor all around
  const ec = X.col(p.roofCol);
  const g = 3.0;
  if (p.y1 > g + 1) {
    const o = 1.0;
    B.quad(X.tile, p.x0 - o, g - 0.2, p.z1 + o, p.x1 + o, g - 0.2, p.z1 + o, p.x1, g + 0.5, p.z1, p.x0, g + 0.5, p.z1, 0, 0, 2, 0, 2, 0.6, 0, 0.6, ec);
    B.quad(X.tile, p.x1 + o, g - 0.2, p.z0 - o, p.x0 - o, g - 0.2, p.z0 - o, p.x0, g + 0.5, p.z0, p.x1, g + 0.5, p.z0, 0, 0, 2, 0, 2, 0.6, 0, 0.6, ec);
    B.quad(X.tile, p.x1 + o, g - 0.2, p.z1 + o, p.x1 + o, g - 0.2, p.z0 - o, p.x1, g + 0.5, p.z0, p.x1, g + 0.5, p.z1, 0, 0, 2, 0, 2, 0.6, 0, 0.6, ec);
    B.quad(X.tile, p.x0 - o, g - 0.2, p.z0 - o, p.x0 - o, g - 0.2, p.z1 + o, p.x0, g + 0.5, p.z1, p.x0, g + 0.5, p.z0, 0, 0, 2, 0, 2, 0.6, 0, 0.6, ec);
  }
  // entrance porch with a small gable roof
  const dx = b.door.x;
  const pw = 3.6;
  const wood = X.col(0x4a3120);
  B.box(X.struct, dx - pw / 2, 0, p.z1, dx - pw / 2 + 0.25, 2.8, p.z1 + 2.2, wood, SIDES);
  B.box(X.struct, dx + pw / 2 - 0.25, 0, p.z1, dx + pw / 2, 2.8, p.z1 + 2.2, wood, SIDES);
  B.gable(X.tile, dx - pw / 2, p.z1, dx + pw / 2, p.z1 + 2.2, 2.8, 1.3, false, 0.35, ec, X.struct, wood);
  if (b.p.noren !== false) B.sign(X.sign, dx - 1.1, dx + 1.1, 1.2, 2.6, p.z1 + 0.05, ucell(X, U.noren), X.grey(1));
  if (b.p.lantern) {
    B.cyl(X.neon, dx - pw / 2 - 0.4, p.z1 + 2.0, 0.22, 1.8, 2.5, 10, X.grey(1), 3);
    B.cyl(X.neon, dx + pw / 2 + 0.4, p.z1 + 2.0, 0.22, 1.8, 2.5, 10, X.grey(1), 3);
  }
  if (b.poi || rng.chance(0.6)) {
    const poiSlot = b.poi ? X.atlas.poiSlot.get(b.poi.id) : undefined;
    const slot = poiSlot !== undefined ? X.atlas.h[poiSlot] : X.atlas.h[X.atlas.pickH(rng, 'wood')];
    B.sign(X.sign, dx - 1.6, dx + 1.6, 3.4, 4.2, p.z1 + 0.06, slot.uv, X.grey(1));
  }
  pitchedRoof(X, p, { endCol: 0x5d4632 });
}

function house(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  walls(X, p, SIDES, 0x6d6862);
  // plinth band
  B.box(X.struct, p.x0 - 0.03, p.y0, p.z0 - 0.03, p.x1 + 0.03, 0.32, p.z1 + 0.03, X.col(0x6d6a66), SIDES);
  // front door with canopy
  const dx = b.door.x;
  B.box(X.struct, dx - 0.55, 0.3, p.z1, dx + 0.55, 2.35, p.z1 + 0.06, X.col(rng.pick([0x4a3324, 0x2f3338, 0x6b4a30, 0x8a8f94])), FRONT | LEFT | RIGHT);
  B.box(X.struct, dx - 0.9, 2.5, p.z1, dx + 0.9, 2.62, p.z1 + 0.9, X.col(0xe8e4dc), SIDES | TOP | BOTTOM);
  B.box(X.struct, dx - 0.8, 0, p.z1, dx + 0.8, 0.3, p.z1 + 0.9, X.col(0xb8b2a8), SIDES | TOP);
  litBox(X, dx + 0.65, 1.7, p.z1 + 0.02, dx + 0.8, 1.9, p.z1 + 0.1, U.warm);
  // balcony on the first floor
  if (b.p.balcony) {
    const bw = Math.min(p.x1 - p.x0 - 1, 4.5);
    const bx = rng.chance(0.5) ? p.x0 + 0.5 : p.x1 - 0.5 - bw;
    const y = p.y1 / 2 + 0.15;
    B.box(X.struct, bx, y - 0.15, p.z1, bx + bw, y, p.z1 + 0.9, X.col(0xdcd7cd), SIDES | TOP | BOTTOM);
    B.box(X.struct, bx, y, p.z1 + 0.84, bx + bw, y + 1.0, p.z1 + 0.9, X.col(rng.pick([0x9aa1a6, 0xe7e2d7, 0x5a5f64])), SIDES | TOP);
  }
  // AC outdoor unit
  B.box(X.struct, p.x1, 0.3, p.z0 + 1, p.x1 + 0.35, 0.95, p.z0 + 1.85, X.col(0xd8d7d2), SIDES | TOP);
  pitchedRoof(X, p, { endCol: p.wall });
  // plot: garden wall, carport, garden
  const plot = b.p.plot;
  if (plot) {
    const wc = X.col(rng.pick([0xb8b4ac, 0xa7a39b, 0xcfc8ba, 0x8c8880]));
    const zf = plot.z1 - 0.2;
    const h = rng.range(0.9, 1.3);
    if (b.p.wallFront) {
      // gap for the path to the door + the carport
      const gaps = [[dx - 0.9, dx + 0.9]];
      if (b.p.carport) {
        const cx0 = b.p.carportLeft ? plot.x0 + 0.5 : p.x1 + 0.3;
        const cx1 = b.p.carportLeft ? p.x0 - 0.3 : plot.x1 - 0.5;
        gaps.push([cx0, cx1]);
      }
      gaps.sort((a, c) => a[0] - c[0]);
      let x = plot.x0 + 0.1;
      for (const gp of gaps) {
        if (gp[0] - x > 0.3) {
          B.box(X.struct, x, -0.3, zf - 0.18, gp[0], h, zf, wc, SIDES | TOP);
          X.box(x, -0.3, zf - 0.18, gp[0], h, zf);
        }
        x = Math.max(x, gp[1]);
      }
      if (plot.x1 - 0.1 - x > 0.3) {
        B.box(X.struct, x, -0.3, zf - 0.18, plot.x1 - 0.1, h, zf, wc, SIDES | TOP);
        X.box(x, -0.3, zf - 0.18, plot.x1 - 0.1, h, zf);
      }
      // side walls along the plot boundary up to the house
      if (rng.chance(0.7)) {
        B.box(X.struct, plot.x0 + 0.05, -0.3, p.z1 - 0.5, plot.x0 + 0.2, h, zf - 0.18, wc, SIDES | TOP);
        X.box(plot.x0 + 0.05, -0.3, p.z1 - 0.5, plot.x0 + 0.2, h, zf - 0.18);
      }
    }
    if (b.p.carport) {
      const cx0 = b.p.carportLeft ? plot.x0 + 0.5 : p.x1 + 0.3;
      const cx1 = b.p.carportLeft ? p.x0 - 0.3 : plot.x1 - 0.5;
      if (cx1 - cx0 > 2.6) {
        const cz0 = p.z1 - 4.5;
        const cz1 = Math.min(plot.z1 - 0.4, p.z1 + 1.5);
        const pc = X.col(0x9ea3a7);
        for (const [x, z] of [[cx0, cz0], [cx0, cz1 - 0.1]]) {
          const px = b.p.carportLeft ? x : cx1 - 0.12;
          B.box(X.metal, px, 0, z, px + 0.12, 2.4, z + 0.12, pc, SIDES);
          X.box(px, 0, z, px + 0.12, 2.4, z + 0.12);
        }
        B.box(X.struct, cx0 - 0.1, 2.4, cz0 - 0.1, cx1 + 0.1, 2.5, cz1 + 0.1, X.col(0xd6dbdc), SIDES | TOP | BOTTOM);
        B.floorQuad(X.struct, cx0, cz0, cx1, cz1, 0.03, X.col(0x8e8b86));
        X.spot((cx0 + cx1) / 2, (cz0 + cz1) / 2, 0);
      }
    }
    if (b.p.garden) {
      // hedge along a side
      const hx = b.p.carportLeft ? plot.x1 - 0.9 : plot.x0 + 0.3;
      B.box(X.struct, hx, 0, p.z1 + 0.3, hx + 0.6, 1.0, zf - 0.3, X.col(0x3f6a36), SIDES | TOP);
    }
  }
}

function villa(X, b, rng) {
  const B = X.B;
  const base = b.parts[0];
  const up = b.parts[1];
  // ground floor: plaster walls with big glazing on the front
  B.box(X.struct, base.x0, base.y0, base.z0, base.x1, base.y1, base.z1, X.col(base.wall), BACK | LEFT | RIGHT);
  const W = base.x1 - base.x0;
  B.box(X.struct, base.x0, base.y0, base.z1 - 0.3, base.x0 + 0.6, base.y1, base.z1, X.col(base.wall), FRONT);
  B.box(X.struct, base.x1 - 0.6, base.y0, base.z1 - 0.3, base.x1, base.y1, base.z1, X.col(base.wall), FRONT);
  const v0 = X.glass.vn;
  B.sign(X.glass, base.x0 + 0.6, base.x1 - 0.6, 0.1, base.y1 - 0.4, base.z1 - 0.25, ucell(X, U.lobby), X.grey(1));
  X.pane(v0, 4, (base.x0 + base.x1) / 2, base.y1 / 2, base.z1 - 0.25, W - 1.2, base.y1 - 0.5);
  B.box(X.struct, base.x0, base.y1 - 0.4, base.z1 - 0.3, base.x1, base.y1, base.z1, X.col(base.wall), FRONT | BOTTOM);
  flatRoof(X, base, { parapetCol: base.wall });
  // upper floor (cantilevered) with facade
  walls(X, up);
  B.box(X.struct, up.x0, up.y0 - 0.05, up.z0, up.x1, up.y0 + 0.05, up.z1, X.col(base.wall), BOTTOM);
  flatRoof(X, up, { parapetCol: base.wall });
  roofClutter(X, up, rng, { solar: rng.chance(0.5), noStair: true });
  // pool + terrace
  const plot = b.p.plot;
  if (plot && b.p.pool) {
    const pz0 = base.z1 + 1;
    const pz1 = plot.z1 - 1.5;
    if (pz1 - pz0 > 2.5) {
      const px0 = base.x0 + 1;
      const px1 = Math.min(base.x1 - 1, px0 + 9);
      B.box(X.struct, px0 - 0.6, -0.3, pz0 - 0.6, px1 + 0.6, 0.15, pz1 + 0.6, X.col(0xe9e4d8), SIDES | TOP);
      ceilingQuadUp(B, X.glass, px0, px1, pz0, pz1, 0.17, ucell(X, U.water), X.grey(1));
    }
  }
  if (plot) {
    const zf = plot.z1 - 0.2;
    const wc = X.col(0xe7e3da);
    const dx = (base.x0 + base.x1) / 2;
    B.box(X.struct, plot.x0 + 0.1, -0.3, zf - 0.25, dx - 1.5, 1.6, zf, wc, SIDES | TOP);
    B.box(X.struct, dx + 1.5, -0.3, zf - 0.25, plot.x1 - 0.1, 1.6, zf, wc, SIDES | TOP);
    X.box(plot.x0 + 0.1, -0.3, zf - 0.25, dx - 1.5, 1.6, zf);
    X.box(dx + 1.5, -0.3, zf - 0.25, plot.x1 - 0.1, 1.6, zf);
    litBox(X, dx - 1.6, 1.2, zf + 0.01, dx - 1.45, 1.45, zf + 0.06, U.warm);
    litBox(X, dx + 1.45, 1.2, zf + 0.01, dx + 1.6, 1.45, zf + 0.06, U.warm);
    b.door.x = dx;
    b.door.z = base.z1;
  }
}

function warehouse(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  if (b.p.barn || b.p.clad) {
    B.box(X.metal, p.x0, p.y0, p.z0, p.x1, p.y1, p.z1, X.col(p.wall), SIDES);
    if (b.p.clad) {
      // concrete plinth + a high clerestory strip on the long faces
      B.box(X.struct, p.x0 - 0.05, p.y0, p.z0 - 0.05, p.x1 + 0.05, 1.0, p.z1 + 0.05, X.col(0x9a968e), SIDES | TOP);
      const g = X.col(0x2e3a44);
      const ys = p.y1 - 2.4;
      B.box(X.struct, p.x0 + 1, ys, p.z1, p.x1 - 1, ys + 1.0, p.z1 + 0.04, g, FRONT);
      B.box(X.struct, p.x0 + 1, ys, p.z0 - 0.04, p.x1 - 1, ys + 1.0, p.z0, g, BACK);
    }
  } else walls(X, p);
  if (b.p.yard && X.lot) yard(X, b, p, rng);
  const W = p.x1 - p.x0;
  // roller shutters / doors along the front
  const n = b.p.barn ? 1 : Math.max(1, Math.min(b.p.docks || 2, Math.floor(W / 7)));
  const sc = X.col(rng.pick([0x9aa0a4, 0x7c8a95, 0xb5b0a3, 0x5f7480]));
  for (let i = 0; i < n; i++) {
    const cx = p.x0 + ((i + 0.5) * W) / n;
    const dw = b.p.barn ? Math.min(W * 0.4, 5) : 4.2;
    const dh = b.p.barn ? Math.min(p.y1 - 0.8, 4.5) : 4.6;
    B.box(X.metal, cx - dw / 2, 0, p.z1, cx + dw / 2, dh, p.z1 + 0.08, sc, FRONT | LEFT | RIGHT);
    B.box(X.struct, cx - dw / 2 - 0.15, dh, p.z1, cx + dw / 2 + 0.15, dh + 0.5, p.z1 + 0.35, X.col(0x6e7378), SIDES | TOP | BOTTOM);
    if (!b.p.barn) litBox(X, cx - 0.3, dh + 0.55, p.z1 + 0.05, cx + 0.3, dh + 0.7, p.z1 + 0.3, U.warm);
  }
  // loading dock + canopy
  if (!b.p.barn) {
    const dz = 2.2;
    B.box(X.struct, p.x0 + 0.5, 0, p.z1, p.x1 - 0.5, 1.1, p.z1 + dz, X.col(0x9a968e), FRONT | TOP | LEFT | RIGHT);
    X.box(p.x0 + 0.5, -0.5, p.z1, p.x1 - 0.5, 1.1, p.z1 + dz);
    B.box(X.metal, p.x0 + 0.5, 5.4, p.z1, p.x1 - 0.5, 5.6, p.z1 + 3.2, X.col(0x8b9399), SIDES | TOP | BOTTOM);
    // company sign high on the front
    if (b.p.sign) {
      const slot = X.atlas.h[X.atlas.pickH(rng, b.style === 'desert' || b.style === 'rural' ? 'enamel' : 'office')];
      const sw = Math.min(W - 4, 12);
      const sy = Math.min(p.y1 - 0.8, 7.2);
      B.sign(X.sign, (p.x0 + p.x1) / 2 - sw / 2, (p.x0 + p.x1) / 2 + sw / 2, sy - sw / 4, sy, p.z1 + 0.05, slot.uv, X.grey(1));
    }
  }
  if (p.roof === 'gable') pitchedRoof(X, p, { metal: true, endCol: b.p.barn ? p.wall : 0x8d8e89 });
  else {
    flatRoof(X, p);
    roofClutter(X, p, rng, { solar: rng.chance(0.4), noStair: true });
  }
}

/** truck apron, perimeter fence (sides + back) and container stacks in a side yard */
function yard(X, b, p, rng) {
  const B = X.B;
  const w = X.lot.w;
  const d = X.lot.d;
  const lx0 = -w / 2 + 0.4, lx1 = w / 2 - 0.4, lz0 = -d / 2 + 0.4, lz1 = d / 2 - 0.4;
  // apron (slightly darker than the lot ground)
  B.floorQuad(X.struct, lx0, p.z1, lx1, lz1, 0.03, X.col(0x5d5e60));
  // fence: posts would be too many triangles — a mesh-like panel band + top rail
  const fc = X.col(0x8c949a);
  const fh = 2.0;
  const panel = (x0, z0, x1, z1) => {
    B.box(X.metal, x0, 0, z0, x1, fh, z1, fc, SIDES);
    X.box(x0, 0, z0, x1, fh, z1);
  };
  panel(lx0, lz0, lx1, lz0 + 0.06);
  panel(lx0, lz0, lx0 + 0.06, lz1 - 6);
  panel(lx1 - 0.06, lz0, lx1, lz1 - 6);
  // containers in the larger side yard
  const left = p.x0 - lx0;
  const right = lx1 - p.x1;
  const side = left > right ? -1 : 1;
  const free = Math.max(left, right);
  const n = b.p.containers || 0;
  if (free < 4 || !n) return;
  const cl = 12.2, cw = 2.44, ch = 2.6;
  const xa = side < 0 ? lx0 + 1 : p.x1 + 1;
  const cols = Math.max(1, Math.min(3, Math.floor((free - 2) / (cw + 0.4))));
  let k = 0;
  for (let c = 0; c < cols && k < n; c++) {
    const x0 = xa + c * (cw + 0.4);
    if (x0 + cw > (side < 0 ? p.x0 - 1 : lx1 - 1)) break;
    for (let z = lz0 + 1.5; z + cl < p.z1 + 6 && k < n; z += cl + 1.2) {
      const stack = rng.irange(1, 3);
      for (let s = 0; s < stack; s++) {
        const col = X.col(rng.pick([0xb2452f, 0x2f6a8e, 0x3b7a4a, 0xc79a2e, 0x7a7f86, 0x8d3f6a, 0xd8d4c8]));
        B.box(X.metal, x0, s * ch, z, x0 + cw, (s + 1) * ch - 0.02, z + cl, col, SIDES | TOP);
      }
      X.box(x0, 0, z, x0 + cw, stack * ch, z + cl);
      k++;
    }
  }
}

function factory(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  walls(X, p);
  // saw-tooth roof: teeth along z, glazing facing -z (north)
  const n = b.p.teeth || 3;
  const D = p.z1 - p.z0;
  const td = D / n;
  const rc = X.col(p.roofCol);
  for (let i = 0; i < n; i++) {
    const z0 = p.z0 + i * td;
    const z1 = z0 + td;
    const y = p.y1;
    const h = p.roofH;
    // sloped plane rising from z1 (low) to z0 (high)
    B.quad(X.metal, p.x0, y, z1, p.x1, y, z1, p.x1, y + h, z0, p.x0, y + h, z0, 0, 0, 4, 0, 4, 1, 0, 1, rc);
    // vertical glazing at z0 facing -z
    const v0 = X.glass.vn;
    B.sign(X.glass, p.x0, p.x1, y, y + h, z0, ucell(X, U.white), X.grey(0.55), 'z', true);
    void v0;
    // end triangles
    B.tri(X.struct, p.x1, y, z1, p.x1, y, z0, p.x1, y + h, z0, 0, 0, 1, 0, 1, 1, X.col(p.wall));
    B.tri(X.struct, p.x0, y, z0, p.x0, y, z1, p.x0, y + h, z0, 0, 0, 1, 0, 1, 1, X.col(p.wall));
    X.hull([p.x0, y, z0, p.x1, y, z0, p.x1, y, z1, p.x0, y, z1, p.x0, y + h, z0, p.x1, y + h, z0]);
  }
  X.box(p.x0, p.y0, p.z0, p.x1, p.y1, p.z1);
  // shutters
  const W = p.x1 - p.x0;
  const sc = X.col(0x8a959c);
  for (let i = 0; i < Math.max(1, Math.floor(W / 14)); i++) {
    const cx = p.x0 + 5 + i * 14;
    B.box(X.metal, cx - 2.4, 0, p.z1, cx + 2.4, 5, p.z1 + 0.08, sc, FRONT | LEFT | RIGHT);
  }
  // chimney
  const lot = X.lot;
  const yardX0 = p.x1 + 1;
  if (b.p.chimney) {
    const cx = Math.max(p.x0 + 2.5, Math.min(p.x1 - 2.5, p.x0 + W * rng.range(0.2, 0.8)));
    const cz = p.z0 - 2.2;
    if (cz - 1.8 > -lot.d / 2 + 0.5) {
      const h = rng.range(26, 42);
      const bands = 5;
      for (let i = 0; i < bands; i++) {
        const y0 = (i * h) / bands;
        B.cyl(X.struct, cx, cz, 1.6 - (i / bands) * 0.5, y0 - (i === 0 ? 1 : 0), y0 + h / bands, 14, X.col(i % 2 ? 0xd23a2c : 0xeeeae2), i === bands - 1 ? 1 : 0);
      }
      X.box(cx - 1.4, -1, cz - 1.4, cx + 1.4, h, cz + 1.4);
      X.light(cx, h + 0.5, cz);
    }
  }
  // tanks
  const tn = b.parts.length ? b.p.tanks : 0;
  for (let i = 0; i < tn; i++) {
    const r = rng.range(2.2, 3.5);
    const tx = Math.min(lot.w / 2 - r - 0.6, yardX0 + r + 0.5 + i * (2 * r + 1.5));
    const tz = p.z0 + r + 0.5;
    if (tx - r < yardX0 - 0.5 || tz + r > lot.d / 2 - 0.5) continue;
    const h = rng.range(6, 11);
    const tc = X.col(rng.pick([0xe6e4de, 0xc9d1d6, 0xd9cfb8]));
    B.cyl(X.metal, tx, tz, r, -0.5, h, 18, tc, 1);
    B.cyl(X.metal, tx, tz, r * 0.6, h, h + r * 0.35, 14, tc, 1);
    X.box(tx - r * 0.85, -0.5, tz - r * 0.85, tx + r * 0.85, h, tz + r * 0.85);
    // pipe to the hall
    if (tx - r > p.x1) B.hcyl(X.metal, p.x1, tx - r * 0.7, h * 0.6, tz, 0.3, 8, X.col(0x8d949a));
  }
  // rooftop pipes / vents
  for (let i = 0; i < 3; i++) {
    const x = p.x0 + rng.range(2, W - 2);
    const z = p.z0 + rng.range(2, D - 2);
    B.cyl(X.metal, x, z, rng.range(0.4, 0.8), p.y1, p.y1 + p.roofH + rng.range(1, 3), 10, X.col(0xa3a9ad), 1);
  }
}

function garage(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const decks = b.p.decks || 3;
  const dh = (p.y1 - 0) / decks;
  const sc = X.col(0xc8c4bb);
  const W = p.x1 - p.x0;
  const D = p.z1 - p.z0;
  // columns
  for (let x = p.x0 + 0.3; x <= p.x1 - 0.3; x += Math.max(6, W / Math.round(W / 8))) {
    for (let z = p.z0 + 0.3; z <= p.z1 - 0.3; z += Math.max(6, D / Math.round(D / 8))) {
      B.box(X.struct, x - 0.3, p.y0, z - 0.3, x + 0.3, p.y1, z + 0.3, sc, SIDES);
    }
  }
  for (let k = 0; k <= decks; k++) {
    const y = k * dh;
    if (k > 0) {
      B.box(X.struct, p.x0, y - 0.35, p.z0, p.x1, y, p.z1, sc, SIDES | TOP | BOTTOM);
      X.box(p.x0, y - 0.35, p.z0, p.x1, y, p.z1);
      // ceiling lights (lit at night)
      for (let x = p.x0 + 4; x < p.x1 - 2; x += 8) litBox(X, x, y - 0.42, p.z0 + 2, x + 1.2, y - 0.35, p.z1 - 2, U.white, BOTTOM);
    } else {
      B.floorQuad(X.struct, p.x0, p.z0, p.x1, p.z1, 0.04, X.col(0x6a6b6a));
    }
    // parapet band
    const top = k === decks ? y + 1.1 : y + 1.0;
    if (k < decks || true) {
      B.box(X.struct, p.x0, y, p.z0, p.x1, top, p.z1, X.col(0xdedad2), SIDES);
      X.box(p.x0, y, p.z1 - 0.2, p.x1, top, p.z1);
      X.box(p.x0, y, p.z0, p.x1, top, p.z0 + 0.2);
    }
  }
  // ramp (visual + hull)
  const rw = 3.6;
  const rx = p.x1 - rw - 0.6;
  B.quad(X.struct, rx, 0, p.z1 + 0.01, rx + rw, 0, p.z1 + 0.01, rx + rw, dh, p.z1 - 12, rx, dh, p.z1 - 12, 0, 0, 1, 0, 1, 4, 0, 4, X.col(0x7d7c79));
  // big P sign
  const py = Math.min(p.y1 - 1, 6);
  B.sign(X.sign, p.x0 + 1, p.x0 + 3.5, py, py + 2.5, p.z1 + 0.05, ucell(X, U.parking), X.grey(1));
  void rng;
}

function school(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  walls(X, p);
  flatRoof(X, p);
  roofClutter(X, p, rng, { tank: true });
  // clock on the front
  const cx = (p.x0 + p.x1) / 2;
  B.sign(X.sign, cx - 1.4, cx + 1.4, p.y1 - 2.8, p.y1 - 0.2, p.z1 + 0.05, ucell(X, U.clock), X.grey(1));
  // entrance canopy
  B.box(X.struct, cx - 3, 3.0, p.z1, cx + 3, 3.25, p.z1 + 2.5, X.col(0xdedad2), SIDES | TOP | BOTTOM);
  // yard (packed sand) + fence
  const y = b.p.yard;
  if (y && y.z1 - y.z0 > 4) {
    B.floorQuad(X.struct, y.x0, y.z0, y.x1, y.z1, 0.04, X.col(0xc9b48e));
    const fc = X.col(0x6f7a72);
    B.box(X.metal, y.x0, 0, y.z1 - 0.05, y.x1, 1.8, y.z1, fc, FRONT | BACK | TOP);
    X.box(y.x0, 0, y.z1 - 0.05, y.x1, 1.8, y.z1);
    // goal posts
    for (const gx of [y.x0 + 3, y.x1 - 3]) {
      const gz = (y.z0 + y.z1) / 2;
      B.box(X.metal, gx - 0.05, 0, gz - 2, gx + 0.05, 2.2, gz - 1.9, X.col(0xf0f0f0), SIDES);
      B.box(X.metal, gx - 0.05, 0, gz + 1.9, gx + 0.05, 2.2, gz + 2, X.col(0xf0f0f0), SIDES);
      B.box(X.metal, gx - 0.05, 2.1, gz - 2, gx + 0.05, 2.2, gz + 2, X.col(0xf0f0f0), SIDES | TOP);
    }
  }
}

function adobe(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  B.box(X.struct, p.x0, p.y0, p.z0, p.x1, p.y1, p.z1, X.col(p.wall), SIDES);
  // windows / door with dark frames
  const W = p.x1 - p.x0;
  const dx = b.door.x;
  B.box(X.struct, dx - 0.7, 0, p.z1, dx + 0.7, 2.4, p.z1 + 0.05, X.col(0x4d3a2a), FRONT);
  for (let x = p.x0 + 1.2; x < p.x1 - 1.2; x += 2.6) {
    if (Math.abs(x + 0.6 - dx) < 1.4) continue;
    B.box(X.struct, x, 1.1, p.z1, x + 1.2, 2.2, p.z1 + 0.05, X.col(0x2e2a26), FRONT);
    if (p.y1 > 5) B.box(X.struct, x, 4.6, p.z1, x + 1.2, 5.7, p.z1 + 0.05, X.col(0x2e2a26), FRONT);
  }
  if (b.p.porch) {
    const wood = X.col(0x6b4a30);
    B.box(X.struct, p.x0, 2.9, p.z1, p.x1, 3.05, p.z1 + 2.2, X.col(0x7b5a3a), SIDES | TOP | BOTTOM);
    for (const x of [p.x0 + 0.2, p.x1 - 0.35]) B.box(X.struct, x, 0, p.z1 + 2.0, x + 0.15, 2.9, p.z1 + 2.15, wood, SIDES);
  }
  const slot = b.poi && X.atlas.poiSlot.get(b.poi.id) !== undefined ? X.atlas.h[X.atlas.poiSlot.get(b.poi.id)] : X.atlas.h[X.atlas.pickH(rng, 'enamel')];
  const sw = Math.min(W - 1, 4.5);
  B.sign(X.sign, (p.x0 + p.x1) / 2 - sw / 2, (p.x0 + p.x1) / 2 + sw / 2, p.y1 - 1.3, p.y1 - 1.3 + sw / 4, p.z1 + 0.06, slot.uv, X.grey(1));
  flatRoof(X, p, { parapetCol: p.wall });
  if (rng.chance(0.4)) roofClutter(X, p, rng, { tank: true, noStair: true });
}

function greenhouse(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const W = p.x1 - p.x0;
  const r = W / 2;
  const L = p.z1 - p.z0;
  // low walls then a vaulted roof along z (hcyl runs along x, so build in a rotated way via quads)
  const gc = X.grey(0.85);
  const n = 8;
  const cx = (p.x0 + p.x1) / 2;
  const wu = ucell(X, U.white);
  const um = (wu.u0 + wu.u1) / 2, vm = (wu.v0 + wu.v1) / 2;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI;
    const a1 = ((i + 1) / n) * Math.PI;
    const x0 = cx + Math.cos(a0) * r, y0 = p.y1 + Math.sin(a0) * p.roofH;
    const x1 = cx + Math.cos(a1) * r, y1 = p.y1 + Math.sin(a1) * p.roofH;
    B.quad(X.glass, x0, y0, p.z1, x0, y0, p.z0, x1, y1, p.z0, x1, y1, p.z1, um, vm, um, vm, um, vm, um, vm, gc);
  }
  const uv = ucell(X, U.white);
  B.sign(X.glass, p.x0, p.x1, 0, p.y1, p.z1, uv, gc);
  B.sign(X.glass, p.x0, p.x1, 0, p.y1, p.z0, uv, gc, 'z', true);
  B.sign(X.glass, p.z0, p.z1, 0, p.y1, p.x1, uv, gc, 'x', false);
  B.sign(X.glass, p.z0, p.z1, 0, p.y1, p.x0, uv, gc, 'x', true);
  X.box(p.x0, p.y0, p.z0, p.x1, p.y1 + p.roofH * 0.7, p.z1);
  void L;
  void rng;
}

function construction(X, b, rng) {
  const B = X.B;
  const p = b.parts[0];
  const floors = b.p.floors || 4;
  const fh = (p.y1 - 0) / floors;
  const conc = X.col(0xa5a29b);
  const W = p.x1 - p.x0;
  const D = p.z1 - p.z0;
  const nx = Math.max(2, Math.round(W / 7));
  const nz = Math.max(2, Math.round(D / 7));
  for (let k = 1; k <= floors; k++) {
    const y = k * fh;
    // the top floors are unfinished: columns only / partial slab
    const slab = k < floors || rng.chance(0.4);
    if (slab) {
      B.box(X.struct, p.x0, y - 0.3, p.z0, p.x1, y, p.z1, conc, SIDES | TOP | BOTTOM);
      X.box(p.x0, y - 0.3, p.z0, p.x1, y, p.z1);
    }
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= nz; j++) {
        if (k === floors && rng.chance(0.4)) continue;
        const x = p.x0 + (i * W) / nx;
        const z = p.z0 + (j * D) / nz;
        B.box(X.struct, Math.max(p.x0, x - 0.3), y - fh, Math.max(p.z0, z - 0.3), Math.min(p.x1, x + 0.3), y - 0.3, Math.min(p.z1, z + 0.3), conc, SIDES);
      }
    }
    // scaffolding + mesh sheet on the front
    if (k <= floors) {
      B.box(X.metal, p.x0 - 1.2, y - fh, p.z1 + 0.8, p.x1 + 1.2, y - fh + 0.08, p.z1 + 1.6, X.col(0x8a8f94), TOP | BOTTOM | FRONT);
    }
  }
  // green mesh sheet over the scaffolding
  B.box(X.struct, p.x0 - 1.2, 0, p.z1 + 1.6, p.x1 + 1.2, p.y1 - fh * 0.5, p.z1 + 1.65, X.col(0x4f7a5c), FRONT | BACK);
  X.box(p.x0 - 1.2, -0.5, p.z1 + 0.8, p.x1 + 1.2, p.y1 - fh * 0.5, p.z1 + 1.65);
  // site fence (white panels) around the lot
  const s = b.p.site;
  if (s) {
    const fc = X.col(0xe9e8e3);
    const h = 3;
    B.box(X.struct, s.x0, -0.3, s.z1 - 0.1, s.x1, h, s.z1, fc, SIDES | TOP);
    B.box(X.struct, s.x0, -0.3, s.z0, s.x1, h, s.z0 + 0.1, fc, SIDES | TOP);
    B.box(X.struct, s.x0, -0.3, s.z0 + 0.1, s.x0 + 0.1, h, s.z1 - 0.1, fc, SIDES | TOP);
    B.box(X.struct, s.x1 - 0.1, -0.3, s.z0 + 0.1, s.x1, h, s.z1 - 0.1, fc, SIDES | TOP);
    X.box(s.x0, -0.3, s.z1 - 0.1, s.x1, h, s.z1);
    X.box(s.x0, -0.3, s.z0, s.x1, h, s.z0 + 0.1);
    X.box(s.x0, -0.3, s.z0 + 0.1, s.x0 + 0.1, h, s.z1 - 0.1);
    X.box(s.x1 - 0.1, -0.3, s.z0 + 0.1, s.x1, h, s.z1 - 0.1);
    // company sign on the fence
    const slot = X.atlas.h[X.atlas.pickH(rng, 'office')];
    B.sign(X.sign, -3, 3, 1.2, 2.7, s.z1 + 0.01, slot.uv, X.grey(1));
    // site office container
    const ox = s.x0 + 1;
    const oz = s.z0 + 1;
    if (p.x0 - ox > 7) {
      B.box(X.metal, ox, 0, oz, ox + 6, 2.6, oz + 2.4, X.col(0xd9dde0), SIDES | TOP);
      X.box(ox, 0, oz, ox + 6, 2.6, oz + 2.4);
    }
  }
  // tower crane
  if (b.p.crane) crane(X, p, b.p.craneH, b.p.craneYaw, rng);
}

function crane(X, p, H, yaw, rng) {
  const B = X.B;
  const yc = X.col(0xf2c21b);
  const mx = craneMastX(p, X.lot ? X.lot.w : 1e9);
  const mz = (p.z0 + p.z1) / 2;
  const s = 1.0;
  // mast (lattice look: 4 corner posts + bracing quads)
  for (const [dx, dz] of [[-s, -s], [s, -s], [-s, s], [s, s]]) B.box(X.metal, mx + dx - 0.12, -0.5, mz + dz - 0.12, mx + dx + 0.12, H, mz + dz + 0.12, yc, SIDES);
  for (let y = 0; y < H; y += 2.5) {
    B.box(X.metal, mx - s, y, mz - s - 0.05, mx + s, y + 0.12, mz - s + 0.05, yc, SIDES);
    B.box(X.metal, mx - s, y, mz + s - 0.05, mx + s, y + 0.12, mz + s + 0.05, yc, SIDES);
  }
  X.box(mx - s, -0.5, mz - s, mx + s, H, mz + s);
  // jib + counter-jib along a fixed axis-aligned direction (lot-local)
  const q = Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2);
  const c = Math.round(Math.cos(q)), sn = Math.round(Math.sin(q));
  const L = Math.min(45, 20 + H * 0.5);
  const Lc = L * 0.3;
  // build as a long thin box rotated: approximate with segments
  const seg = 10;
  for (let i = -Math.round((seg * Lc) / L); i < seg; i++) {
    const t0 = (i / seg) * L;
    const t1 = ((i + 1) / seg) * L;
    const x0 = mx + c * t0, z0 = mz + sn * t0;
    const x1 = mx + c * t1, z1 = mz + sn * t1;
    const xa = Math.min(x0, x1) - 0.5, xb = Math.max(x0, x1) + 0.5;
    const za = Math.min(z0, z1) - 0.5, zb = Math.max(z0, z1) + 0.5;
    B.box(X.metal, xa, H, za, xb, H + 1.2, zb, yc, SIDES | TOP | BOTTOM);
  }
  // counterweight + cab
  B.box(X.struct, mx - c * Lc - 1.5, H - 1.2, mz - sn * Lc - 1.5, mx - c * Lc + 1.5, H + 0.2, mz - sn * Lc + 1.5, X.col(0x9a9893), SIDES | TOP | BOTTOM);
  B.box(X.metal, mx - 1.2, H - 2.2, mz - 1.2, mx + 1.2, H, mz + 1.2, X.col(0xe9e6de), SIDES | BOTTOM);
  // apex
  B.box(X.metal, mx - 0.3, H + 1.2, mz - 0.3, mx + 0.3, H + 6, mz + 0.3, yc, SIDES | TOP);
  // hook line
  const hx = mx + c * L * 0.6, hz = mz + sn * L * 0.6;
  B.box(X.metal, hx - 0.03, H * 0.45, hz - 0.03, hx + 0.03, H, hz + 0.03, X.col(0x222222), SIDES);
  B.box(X.metal, hx - 0.3, H * 0.45 - 0.6, hz - 0.3, hx + 0.3, H * 0.45, hz + 0.3, X.col(0xf2c21b), SIDES | TOP | BOTTOM);
  X.light(mx, H + 6.3, mz);
  X.light(mx + c * L, H + 1.4, mz + sn * L);
  void rng;
}

// ------------------------------------------------------------------------------------------------
// open lots: parks, plazas, parking
// ------------------------------------------------------------------------------------------------

/** detailOpen(X, lot, kind, rng) — paths / fountain / pond (park), paving (plaza), bays (parking) */
export function detailOpen(X, lot, kind, rng) {
  const B = X.B;
  const w = lot.w;
  const d = lot.d;
  const x0 = -w / 2 + 0.3, x1 = w / 2 - 0.3, z0 = -d / 2 + 0.3, z1 = d / 2 - 0.3;
  if (kind === 'parking') {
    B.floorQuad(X.struct, x0, z0, x1, z1, 0.03, X.col(0x4c4d4f));
    const lc = X.col(0xe8e8e2);
    const spots = lot.spots && lot.spots.length ? lot.spots : null;
    if (spots) {
      // painted outlines around the world-provided bays
      const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
      for (const sp of spots) {
        const dx = sp.x - lot.cx, dz = sp.z - lot.cz;
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        B.box(X.struct, lx - 1.3, 0.035, lz - 2.5, lx - 1.2, 0.05, lz + 2.5, lc, TOP);
        B.box(X.struct, lx + 1.2, 0.035, lz - 2.5, lx + 1.3, 0.05, lz + 2.5, lc, TOP);
      }
    } else {
      const rows = Math.max(1, Math.floor((d - 7) / 11));
      for (let r = 0; r < rows; r++) {
        const zc = z0 + 3 + r * 11 + 2.75;
        for (let x = x0 + 1; x + 2.6 < x1 - 1; x += 2.7) {
          B.box(X.struct, x, 0.035, zc - 2.6, x + 0.1, 0.05, zc + 2.6, lc, TOP);
          X.spot(x + 1.35, zc, r % 2 ? 0 : Math.PI);
        }
      }
    }
    // pay machine + P sign
    B.box(X.struct, x1 - 1.2, 0, z1 - 1.2, x1 - 0.6, 1.5, z1 - 0.8, X.col(0xd9d6cc), SIDES | TOP);
    B.box(X.metal, x0 + 0.5, 0, z1 - 0.6, x0 + 0.6, 3.2, z1 - 0.5, X.col(0x8a9096), SIDES);
    B.sign(X.sign, x0 + 0.05, x0 + 1.05, 2.3, 3.3, z1 - 0.48, ucell(X, U.parking), X.grey(1));
    return;
  }
  if (kind === 'plaza') {
    B.floorQuad(X.struct, x0, z0, x1, z1, 0.04, X.col(0xc9c1b2));
    // paving grid lines
    const lc = X.col(0xa79f90);
    for (let x = x0 + 4; x < x1; x += 4) B.box(X.struct, x - 0.04, 0.04, z0, x + 0.04, 0.05, z1, lc, TOP);
    const fr = Math.max(2.5, Math.min(w, d) * 0.12);
    fountain(X, 0, 0, fr);
    // planters with low hedges + benches around the fountain (walkable, low colliders)
    const stone = X.col(0xb9b2a5);
    const hedge = X.col(0x3f6b34);
    const wood = X.col(PALETTE.wood[1]);
    const ring = fr + 5;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = Math.cos(a) * ring, pz = Math.sin(a) * ring;
      if (Math.abs(px) > w / 2 - 3 || Math.abs(pz) > d / 2 - 3) continue;
      if (i % 2) {
        B.box(X.struct, px - 1.4, 0, pz - 1.4, px + 1.4, 0.6, pz + 1.4, stone, SIDES | TOP);
        B.box(X.struct, px - 1.2, 0.6, pz - 1.2, px + 1.2, 1.3, pz + 1.2, hedge, SIDES | TOP);
        X.box(px - 1.4, 0, pz - 1.4, px + 1.4, 1.3, pz + 1.4);
      } else {
        B.box(X.struct, px - 1.1, 0.38, pz - 0.3, px + 1.1, 0.46, pz + 0.3, wood, SIDES | TOP);
        B.box(X.struct, px - 0.9, 0, pz - 0.2, px - 0.7, 0.38, pz + 0.2, stone, SIDES);
        B.box(X.struct, px + 0.7, 0, pz - 0.2, px + 0.9, 0.38, pz + 0.2, stone, SIDES);
      }
    }
    return;
  }
  // park: paths + pond + fountain
  const pc = X.col(0xbfae8c);
  B.floorQuad(X.struct, -1.5, z0, 1.5, z1, 0.05, pc);
  B.floorQuad(X.struct, x0, -1.5, x1, 1.5, 0.05, pc);
  const r = Math.min(w, d) * 0.1;
  fountain(X, 0, 0, Math.max(3, r));
  if (w > 40 && d > 40) {
    const px = w * 0.22, pz = -d * 0.22;
    const pr = Math.min(w, d) * 0.12;
    // pond: stone rim + water
    const n = 10;
    disc(X, X.glass, px, pz, pr, 0.06, U.water, 14);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      const sx = px + Math.cos(a) * pr, sz = pz + Math.sin(a) * pr;
      B.box(X.struct, sx - 0.5, -0.2, sz - 0.4, sx + 0.5, 0.35, sz + 0.4, X.col(0x8c8a84), SIDES | TOP);
    }
  }
  void rng;
}

function fountain(X, x, z, r) {
  const B = X.B;
  const stone = X.col(0xd4cfc4);
  B.cyl(X.struct, x, z, r, -0.2, 0.55, 18, stone, 1);
  disc(X, X.glass, x, z, r - 0.25, 0.5, U.water, 16);
  B.cyl(X.struct, x, z, 0.5, 0.5, 1.6, 10, stone, 1);
  B.cyl(X.struct, x, z, 1.1, 1.6, 1.8, 12, stone, 1);
  X.box(x - r * 0.75, -0.2, z - r * 0.75, x + r * 0.75, 0.55, z + r * 0.75);
}

/** disc(X, bucket, x, z, r, y, cell, seg) — upward-facing disc textured with a utility cell */
function disc(X, bucket, x, z, r, y, cell, seg) {
  const uv = ucell(X, cell);
  const um = (uv.u0 + uv.u1) / 2, vm = (uv.v0 + uv.v1) / 2;
  const ru = (uv.u1 - uv.u0) * 0.45, rv = (uv.v1 - uv.v0) * 0.45;
  const g = X.grey(1);
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    // CCW seen from above: centre, p(a1), p(a0) with z = sin → (x,z) plane orientation check in tri()
    X.B.tri(bucket, x, y, z, x + Math.cos(a1) * r, y, z + Math.sin(a1) * r, x + Math.cos(a0) * r, y, z + Math.sin(a0) * r,
      um, vm, um + Math.cos(a1) * ru, vm - Math.sin(a1) * rv, um + Math.cos(a0) * ru, vm - Math.sin(a0) * rv, g);
  }
}

export { facadeKind };
