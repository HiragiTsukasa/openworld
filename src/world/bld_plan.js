// MUGEN CITY — buildings: lot planning (pure helper, no system).
//
// planLot(lot, ctx) → LotPlan {lot, open, buildings: [B]} — deterministic from lot.seed.
// A building B holds its massing as `parts` (lot-local boxes, y relative to lot.y):
//   {x0, z0, x1, z1, y0, y1, fac (facade id | -1), tint, wall (hex for plain walls),
//    roof 'flat'|'gable'|'hip'|'saw'|'none', roofH, ridgeX, roofCol, over, facBase, parapet, kind}
// Lot frame: x along the frontage, +z towards the street (front edge at z = d/2), y up.
// The LOD0 detail pass (bld_detail.js) decorates these parts; LOD1 shells and the far skyline
// render them as boxes / prisms; colliders are made from them.

import { G } from '../core/game.js';
import { RNG } from '../core/rng.js';
import { facadeId, PALETTE } from './bld_shared.js';

/** typologies whose roofs are flat and walkable at roofY */
const FLAT_TYPES = new Set(['tower', 'office', 'zakkyo', 'apartment', 'danchi', 'villa', 'warehouse', 'garage', 'school',
  'hotel', 'resort', 'adobe', 'shophouse_flat', 'construction', 'kiosk', 'factory']);

function snap(len, unit, min) {
  const n = Math.max(min || 1, Math.floor(len / unit + 1e-6));
  return n * unit;
}

/** make a part (defaults filled) */
function part(x0, z0, x1, z1, y0, y1, o) {
  const p = {
    x0, z0, x1, z1, y0, y1,
    fac: -1, tint: 1, wall: 0xbdb8ae, roof: 'flat', roofH: 0, ridgeX: true, roofCol: 0x86847f, over: 0,
    facBase: 0, parapet: 0, kind: 'main',
  };
  if (o) Object.assign(p, o);
  return p;
}

class Ctx {
  constructor() {
    this.style = 'residential';
    this.wealth = 0.5;
    this.density = 0.5;
    this.metrics = null; // (facId) → {bay, floor}
  }
}

/**
 * planLot(lot, ctx) → {lot, open, buildings}
 * ctx: {style, wealth, density, metrics(facId) → {bay, floor}}
 */
export function planLot(lot, ctx) {
  const rng = new RNG(((lot.seed >>> 0) ^ 0x6b1d) >>> 0);
  const plan = { lot, open: null, buildings: [], extras: [], sides: ctx.sides === undefined ? 1 : ctx.sides | 1, party: neighbourSides(lot) };
  const zone = lot.zone || 'residential';
  const poiType = lot.poi ? lot.poi.type : null;
  const S = ctx.style;
  const w = lot.w;
  const d = lot.d;
  const R = { x0: -w / 2 + 0.4, z0: -d / 2 + 0.4, x1: w / 2 - 0.4, z1: d / 2 - 0.4 };
  const env = { lot, rng, ctx, plan, poiType };

  if (zone === 'park') {
    plan.open = 'park';
    return plan;
  }
  if (zone === 'plaza') {
    plan.open = 'plaza';
    return plan;
  }
  // slopes: keep the footprints off the lattice banks at stepped edges
  const bank = lotBanks(lot);
  if (bank) {
    plan.bank = bank;
    R.x0 += bank.x0;
    R.x1 -= bank.x1;
    R.z0 += bank.z0;
    R.z1 -= bank.z1;
  }
  if (zone === 'parking') {
    if ((S === 'downtown' || S === 'neon') && w * d > 900 && rng.chance(0.55) && !poiType) addB(env, planGarage(env, R));
    else plan.open = 'parking';
    return finish(plan);
  }
  if (zone === 'farm' || S === 'village' && zone !== 'commercial' && zone !== 'office') {
    planFarm(env, R);
    return finish(plan);
  }

  // POI overrides
  if (poiType === 'hotel') {
    addB(env, S === 'beach' ? planResort(env, R) : planTower(env, R, { hotel: true }));
    return finish(plan);
  }

  // construction sites in dense districts
  if (!poiType && (zone === 'office' || zone === 'commercial' || zone === 'residential') && ctx.density > 0.45 && w * d > 500 && rng.chance(0.045)) {
    addB(env, planConstruction(env, R));
    return finish(plan);
  }

  switch (zone) {
    case 'office':
      if (S === 'downtown' && w * d > 1250 && ctx.density > 0.6 && rng.chance(0.3 + ctx.density * 0.15)) addB(env, planTower(env, R, {}));
      else if (S === 'campus') addB(env, planSchool(env, R));
      else addB(env, planOffice(env, R));
      break;
    case 'commercial':
      if (S === 'neon') planRow(env, R, 'zakkyo');
      else if (S === 'downtown') {
        if (w * d > 1500 && rng.chance(0.15) && ctx.density > 0.6) addB(env, planTower(env, R, {}));
        else if (rng.chance(0.45)) planRow(env, R, 'zakkyo');
        else addB(env, planOffice(env, R, { shops: true }));
      } else if (S === 'oldtown') planRow(env, R, 'machiya');
      else if (S === 'beach') planRow(env, R, 'beachshop');
      else if (S === 'desert') planRow(env, R, 'adobe');
      else if (S === 'onsen') planRow(env, R, rng.chance(0.5) ? 'ryokan' : 'machiya');
      else if (S === 'fishing' || S === 'rural' || S === 'village') planRow(env, R, 'shophouse');
      else planRow(env, R, rng.chance(0.35) ? 'zakkyo' : 'shophouse');
      break;
    case 'residential':
      if (S === 'beach') addB(env, planResort(env, R));
      else if (S === 'onsen') addB(env, planRyokan(env, R));
      else if (S === 'desert') planRow(env, R, 'adobe');
      else if (S === 'oldtown') planRow(env, R, 'machiya');
      else if (S === 'hills') planHouses(env, R, 'villa');
      else if (S === 'fishing' || S === 'rural') planHouses(env, R, 'house');
      else if (w * d > 2000 && ctx.wealth < 0.5 && rng.chance(0.6)) planDanchi(env, R);
      else addB(env, planApartment(env, R));
      break;
    case 'industrial':
      if (S === 'desert' || S === 'rural' || S === 'village') addB(env, planWarehouse(env, R, { barn: true }));
      else if (rng.chance(0.5)) planFactory(env, R);
      else addB(env, planWarehouse(env, R, {}));
      break;
    case 'special':
      if (S === 'campus' || rng.chance(0.4)) addB(env, planSchool(env, R));
      else addB(env, planOffice(env, R, {}));
      break;
    case 'house':
    default:
      if (S === 'hills') planHouses(env, R, 'villa');
      else if (S === 'oldtown') planRow(env, R, 'machiya');
      else if (S === 'desert') planRow(env, R, 'adobe');
      else if (S === 'beach') planHouses(env, R, 'beachhouse');
      else if (S === 'downtown' || S === 'neon') addB(env, planApartment(env, R));
      else planHouses(env, R, 'house');
      break;
  }
  return finish(plan);
}

/** lot zones with buildings (a neighbour lot of another zone leaves a side open to view) */
const BUILT_ZONES = new Set(['commercial', 'office', 'residential', 'house', 'industrial', 'special']);
const _nb = [[2, 0, -1], [4, 1, 0], [8, -1, 0]];

/**
 * neighbourSides(lot) → bit mask of lot sides (2 back, 4 right, 8 left) with a built-up
 * neighbouring lot right next to them: only those may carry blank party walls (bld_detail).
 */
function neighbourSides(lot) {
  const W = G.world;
  if (!W || typeof W.lotAt !== 'function') return 2 | 4 | 8;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  let mask = 0;
  for (const [bit, sx, sz] of _nb) {
    let hits = 0;
    for (const f of [-0.3, 0, 0.3]) {
      const lx = sx !== 0 ? sx * (lot.w / 2 + 2.2) : f * lot.w;
      const lz = sz !== 0 ? sz * (lot.d / 2 + 2.2) : f * lot.d;
      let o = null;
      try {
        o = W.lotAt(lot.cx + lx * c + lz * s, lot.cz - lx * s + lz * c);
      } catch (_) {
        o = null;
      }
      if (o && o !== lot && BUILT_ZONES.has(o.zone)) hits++;
    }
    if (hits >= 2) mask |= bit;
  }
  return mask;
}

// ---- slopes: lot banks -------------------------------------------------------------------------
// A lot pad is level at lot.y, but the terrain is a 4 m lattice: where the ground just outside an
// edge (a sloped street, a neighbouring pad on another level) differs, the lattice cell straddling
// that edge carries the step a few metres into the lot as a bank. Footprints keep off a rising
// bank (no wall digs into it) and buildings next to a falling one get a foundation plinth down to
// the ground (`b.plinth`, bld_detail); bld_detail adds retaining walls along stepped edges.
/** tolerated rise of the ground under a wall (m) */
export const BANK_RISE = 0.35;
/** reach of a lattice bank into the lot (4 m cells, rotated lots) */
const BANK_REACH = 4.6;
/** edges in lot frame: [key, outward normal x, z] */
const _edges = [['z1', 0, 1], ['z0', 0, -1], ['x1', 1, 0], ['x0', -1, 0]];

/**
 * lotBanks(lot) → {x0, x1, z0, z1 (footprint insets, m), drop (deepest fall outside, m)} or null
 * on level ground. 8 direct height samples 2.2 m outside the corners and edge midpoints.
 */
export function lotBanks(lot) {
  const W = G.world;
  if (!W || typeof W.sampleHeight !== 'function') return null;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const ox = lot.w / 2 + 2.2;
  const oz = lot.d / 2 + 2.2;
  const at = (lx, lz) => W.sampleHeight(lot.cx + lx * c + lz * s, lot.cz - lx * s + lz * c) - lot.y;
  // corners (+x+z, -x+z, -x-z, +x-z) and edge midpoints
  const k0 = at(ox, oz);
  const k1 = at(-ox, oz);
  const k2 = at(-ox, -oz);
  const k3 = at(ox, -oz);
  const m = { z1: at(0, oz), z0: at(0, -oz), x1: at(ox, 0), x0: at(-ox, 0) };
  const ends = { z1: [k0, k1], z0: [k2, k3], x1: [k0, k3], x0: [k1, k2] };
  const out = { x0: 0, x1: 0, z0: 0, z1: 0, drop: 0 };
  let any = false;
  for (const [k] of _edges) {
    const hi = Math.max(m[k], ends[k][0], ends[k][1]);
    const lo = Math.min(m[k], ends[k][0], ends[k][1]);
    if (hi > BANK_RISE) {
      // the street front keeps closer (a shopfront set far back reads wrong): at most 3 m
      out[k] = Math.min(k === 'z1' ? 3 : 5, BANK_REACH * (1 - BANK_RISE / hi));
      any = true;
    }
    if (-lo > out.drop) out.drop = -lo;
  }
  if (out.drop > 1) any = true;
  if (!any) return null;
  // never squeeze the buildable area below 60 % per axis
  const sx = (lot.w - 0.8) * 0.4;
  if (out.x0 + out.x1 > sx) {
    const f = sx / (out.x0 + out.x1);
    out.x0 *= f;
    out.x1 *= f;
  }
  const sz = (lot.d - 0.8) * 0.4;
  if (out.z0 + out.z1 > sz) {
    const f = sz / (out.z0 + out.z1);
    out.z0 *= f;
    out.z1 *= f;
  }
  return out;
}

/** keep every footprint inside the lot (tiny / odd lots): clamp parts, drop degenerate ones */
function contain(plan) {
  const lot = plan.lot;
  const hx = lot.w / 2 - 0.2;
  const hz = lot.d / 2 - 0.2;
  const out = [];
  for (const b of plan.buildings) {
    const keep = [];
    for (const p of b.parts) {
      if (p.kind === 'spire') {
        keep.push(p);
        continue;
      }
      p.x0 = Math.max(-hx, p.x0);
      p.x1 = Math.min(hx, p.x1);
      p.z0 = Math.max(-hz, p.z0);
      p.z1 = Math.min(hz, p.z1);
      if (p.x1 - p.x0 > 0.8 && p.z1 - p.z0 > 0.8 && p.y1 > p.y0) keep.push(p);
      else if (keep.length === 0 && p === b.parts[0]) break; // main part gone → drop building
    }
    if (!keep.length || keep[0] !== b.parts[0]) continue;
    b.parts = keep;
    const m = keep[0];
    if (!b.door || !Number.isFinite(b.door.x)) b.door = { x: (m.x0 + m.x1) * 0.5, z: m.z1 };
    b.door.x = Math.max(m.x0 + 0.5, Math.min(m.x1 - 0.5, b.door.x));
    b.door.z = Math.min(b.door.z, hz);
    out.push(b);
  }
  if (out.length !== plan.buildings.length) {
    plan.buildings = out;
    for (let i = 0; i < out.length; i++) {
      out[i].k = i;
      out[i].id = lot.id * 16 + i;
    }
  }
}

function finish(plan) {
  contain(plan);
  // the POI building: the one nearest the POI point (front-most), defaults to the first
  const lot = plan.lot;
  if (lot.poi && plan.buildings.length) {
    let best = plan.buildings[0];
    let bd = Infinity;
    const c = Math.cos(lot.yaw);
    const s = Math.sin(lot.yaw);
    const px = Number.isFinite(lot.poi.x) ? lot.poi.x : lot.cx + Math.sin(lot.yaw) * lot.d * 0.5;
    const pz = Number.isFinite(lot.poi.z) ? lot.poi.z : lot.cz + Math.cos(lot.yaw) * lot.d * 0.5;
    const dx = px - lot.cx;
    const dz = pz - lot.cz;
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    for (const b of plan.buildings) {
      const m = b.parts[0];
      const cx = (m.x0 + m.x1) * 0.5;
      const dd = Math.abs(cx - lx) + Math.abs(m.z1 - lz) * 0.5;
      if (dd < bd) {
        bd = dd;
        best = b;
      }
    }
    best.poi = lot.poi;
    best.door.x = Math.max(best.parts[0].x0 + 1, Math.min(best.parts[0].x1 - 1, lx));
  }
  return plan;
}

/** room kept above a building under a runway approach cap for roof clutter (m) */
const APPROACH_MARGIN = 4;

const DEFAULT_ROOFS = new Set([0x86847f, 0x8d8b86, 0x7c7e80]);
const FLAT_ROOFS = [0x6f6d69, 0x605e5b, 0x77726a, 0x5b6061, 0x6a7069, 0x7d756b, 0x56595c, 0x837f78];

function addB(env, b) {
  if (!b) return null;
  const { lot, plan } = env;
  b.k = plan.buildings.length;
  b.id = lot.id * 16 + b.k;
  b.lot = lot;
  b.style = env.ctx.style;
  // aggregate height / roof
  let top = 0;
  let roofTop = 0;
  for (const p of b.parts) {
    const t = p.y1 + (p.roof === 'gable' || p.roof === 'hip' || p.roof === 'saw' ? p.roofH : p.parapet);
    if (t > top) top = t;
    if (p.kind !== 'crown' && p.kind !== 'spire' && p.y1 > roofTop) roofTop = p.y1;
  }
  b.height = Math.max(b.height || 0, top);
  // runway approach (lots.js `lot.maxH`): nothing may pierce the 1:20 surface — roof clutter,
  // billboards and masts included (4 m margin); a building that does not fit is not built
  if (lot.maxH !== undefined && b.height + APPROACH_MARGIN > lot.maxH) return null;
  // a lot edge falling away: a concrete foundation down to the ground (bld_detail draws it)
  if (plan.bank && plan.bank.drop > 1) b.plinth = -Math.min(plan.bank.drop + 0.4, 9);
  // flat roofs: weathered membrane / concrete tones, one per building (plain grey reads as white from above)
  const rc = FLAT_ROOFS[(Math.imul(b.id, 0x85ebca6b) >>> 9) % FLAT_ROOFS.length];
  for (const p of b.parts) if (p.roof === 'flat' && DEFAULT_ROOFS.has(p.roofCol)) p.roofCol = rc;
  b.roofRel = b.roofRel !== undefined ? b.roofRel : roofTop;
  b.flatRoof = b.flatRoof !== undefined ? b.flatRoof : FLAT_TYPES.has(b.type);
  if (!b.door) {
    const m = b.parts[0];
    b.door = { x: (m.x0 + m.x1) * 0.5, z: m.z1 };
  }
  if (!b.poi) b.poi = null;
  plan.buildings.push(b);
  return b;
}

function B(type, parts, extra) {
  const b = { type, parts, height: 0, door: null, p: extra || {} };
  return b;
}

function m(env, fac) {
  return env.ctx.metrics(fac);
}

function tint(rng) {
  return 0.86 + rng.next() * 0.24;
}

// ------------------------------------------------------------------------------------------------
// typologies
// ------------------------------------------------------------------------------------------------

function planTower(env, R, o) {
  const { rng, ctx } = env;
  const glass = o.hotel ? rng.chance(0.4) : rng.chance(0.45);
  const fac = glass ? facadeId('glass', rng.irange(1, 3)) : facadeId('office', rng.irange(1, 4));
  const pfac = rng.chance(0.5) ? facadeId('shop', rng.irange(1, 4)) : facadeId('office', rng.irange(1, 4));
  const M = m(env, fac);
  const PM = m(env, pfac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const groundH = 5.2;
  const podFloors = rng.irange(1, 3);
  const podH = groundH + podFloors * PM.floor;
  const pod = part(R.x0 + 0.6, R.z0 + 0.6, R.x1 - 0.6, R.z1 - 1.6, -1.2, podH, {
    fac: pfac, tint: tint(rng), facBase: groundH, parapet: 1.0, kind: 'podium', wall: 0xc9c4b8, roofCol: 0x8d8b86,
  });
  // shaft
  const sw = snap(Math.min(W, D) * rng.range(0.52, 0.72), M.bay, 4);
  const sd = snap(Math.min(D - 4, sw * rng.range(0.8, 1.25)), M.bay, 4);
  const cx = (R.x0 + R.x1) * 0.5 + rng.range(-1, 1) * Math.max(0, (W - sw) * 0.25);
  const cz = (R.z0 + R.z1) * 0.5 - Math.max(0, (D - sd) * 0.2);
  const tall = 0.55 + ctx.density * 0.45 + ctx.wealth * 0.2;
  const r = rng.next();
  let floors = Math.round((12 + r * r * 38) * tall);
  if (o.hotel) floors = Math.max(12, Math.round(floors * 0.75));
  const shaftTop = podH + floors * M.floor;
  const parts = [pod];
  const steps = rng.chance(0.55) ? rng.irange(1, 2) : 0;
  let x0 = cx - sw / 2;
  let x1 = cx + sw / 2;
  let z0 = cz - sd / 2;
  let z1 = cz + sd / 2;
  let yb = podH;
  const tw = tint(rng);
  for (let k = 0; k <= steps; k++) {
    const yt = k === steps ? shaftTop : yb + Math.round(((shaftTop - podH) * rng.range(0.45, 0.65)) / M.floor) * M.floor;
    parts.push(part(x0, z0, x1, z1, yb - 0.01, yt, { fac, tint: tw, facBase: podH, parapet: k === steps ? 0 : 0.9, kind: k === 0 ? 'main' : 'tier', wall: 0x9aa3a8, roofCol: 0x7c7e80 }));
    yb = yt;
    const inset = M.bay * (k === 0 && x1 - x0 > M.bay * 6 ? 1 : 1);
    if (x1 - x0 - 2 * inset >= M.bay * 3) {
      x0 += inset;
      x1 -= inset;
    }
    if (z1 - z0 - 2 * inset >= M.bay * 3) {
      z0 += inset;
      z1 -= inset;
    }
  }
  // crown
  const crown = rng.irange(0, 3); // 0 helipad, 1 spire, 2 lit crown + mast, 3 slanted crown
  const top = parts[parts.length - 1];
  const cH = crown === 0 ? 1.4 : rng.range(4, 9);
  parts.push(part(top.x0, top.z0, top.x1, top.z1, top.y1, top.y1 + cH, { fac: -1, wall: 0x2b3238, kind: 'crown', parapet: 0 }));
  const b = B(o.hotel ? 'hotel' : 'tower', parts, {
    crown, groundH, glass, spireH: crown === 1 ? rng.range(18, 45) : crown === 2 ? rng.range(8, 16) : 0,
    helipad: crown === 0, shops: true, signs: rng.irange(1, 3),
  });
  b.roofRel = top.y1 + (crown === 0 ? cH : 0);
  b.flatRoof = crown === 0 || crown === 2;
  b.door = { x: (pod.x0 + pod.x1) * 0.5, z: pod.z1 };
  b.tall = true;
  b.groundH = groundH;
  return b;
}

function planOffice(env, R, o) {
  const { rng, ctx } = env;
  const glass = ctx.style === 'downtown' && rng.chance(0.35);
  const fac = glass ? facadeId('glass', rng.irange(1, 3)) : facadeId('office', rng.irange(1, 4));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = snap(Math.min(W, 44), M.bay, 3);
  const bd = snap(Math.min(D - 1, 34), M.bay, 3);
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  const z1 = R.z1 - (rng.chance(0.5) ? 0.4 : 2.0);
  const groundH = rng.range(4.2, 5.2);
  const base = ctx.style === 'downtown' ? 6 : ctx.style === 'campus' ? 3 : 3;
  const floors = Math.max(2, Math.round(base + rng.range(0, 9) * (0.4 + ctx.density * 0.8)));
  const y1 = groundH + floors * M.floor;
  const parts = [part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, { fac, tint: tint(rng), facBase: groundH, parapet: rng.range(0.6, 1.3), wall: 0xbdb7ab })];
  if (floors > 6 && rng.chance(0.4)) {
    const k = rng.irange(1, 2) * M.floor;
    parts.push(part(x0 + M.bay, z1 - bd + M.bay, x0 + bw - M.bay, z1 - M.bay, y1 - 0.01, y1 + k, { fac, tint: parts[0].tint, facBase: groundH, parapet: 0.8, kind: 'tier' }));
  }
  const b = B('office', parts, { groundH, shops: (o && o.shops) || rng.chance(0.55), signs: 1 });
  b.groundH = groundH;
  b.tall = y1 > 45;
  return b;
}

function planApartment(env, R) {
  const { rng, ctx } = env;
  const fac = facadeId('apartment', rng.irange(1, 4));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = snap(Math.min(W - 1, 48), M.bay, 3);
  const bd = snap(Math.min(D - 4, rng.range(11, 16)), M.bay, 3);
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  const z1 = R.z1 - 2.2;
  const groundH = 3.4;
  const floors = Math.max(3, Math.round(rng.range(3, 11) * (0.5 + ctx.density * 0.7)));
  const y1 = groundH + floors * M.floor;
  const parts = [part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, { fac, tint: tint(rng), facBase: groundH, parapet: 1.1, wall: 0xd6cfc2 })];
  // stair / elevator core at the back
  const coreW = 4.2;
  const cxp = x0 + bw * rng.range(0.3, 0.7);
  parts.push(part(cxp - coreW / 2, z1 - bd - 2.6, cxp + coreW / 2, z1 - bd + 0.01, -1.2, y1 + 2.8, { fac: -1, wall: 0xc8c1b4, kind: 'core', parapet: 0 }));
  // second block behind on deep lots
  const b = B('apartment', parts, { groundH, balconies: true, lobby: true, shops: ctx.density > 0.55 && rng.chance(0.4) });
  b.groundH = groundH;
  b.tall = y1 > 45;
  if (D - bd > 30) {
    const bd2 = snap(Math.min(D - bd - 18, 14), M.bay, 3);
    if (bd2 >= 9) {
      const z1b = R.z0 + bd2 + 0.5;
      const f2 = Math.max(3, floors + rng.irange(-2, 2));
      const y2 = groundH + f2 * M.floor;
      addB(env, B('apartment', [part(x0, z1b - bd2, x0 + bw, z1b, -1.2, y2, { fac, tint: tint(rng), facBase: groundH, parapet: 1.1, wall: 0xd6cfc2 })], { groundH, balconies: true, lobby: false }));
      env.plan.buildings[env.plan.buildings.length - 1].groundH = groundH;
      env.plan.buildings[env.plan.buildings.length - 1].door = { x: x0 + bw / 2, z: z1b };
    }
  }
  return b;
}

function planDanchi(env, R) {
  const { rng } = env;
  const fac = facadeId('apartment', rng.irange(1, 4));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = snap(Math.min(W - 6, 70), M.bay, 4);
  const bd = snap(9.5, M.bay, 3);
  const floors = rng.irange(4, 5);
  const groundH = M.floor;
  const y1 = groundH + (floors - 1) * M.floor;
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  let z = R.z1 - 5;
  let n = 0;
  while (z - bd > R.z0 + 1 && n < 3) {
    const b = B('danchi', [part(x0, z - bd, x0 + bw, z, -1.2, y1, { fac, tint: tint(rng) * 0.97, facBase: 0, parapet: 0.9, wall: 0xe4ddcf })], { groundH, balconies: true, number: n });
    b.groundH = 0;
    b.door = { x: x0 + bw * 0.5, z };
    addB(env, b);
    z -= bd + 16;
    n++;
  }
}

/** a row of narrow buildings along the frontage: zakkyo / shophouse / machiya / beachshop / adobe / ryokan */
function planRow(env, R, kind) {
  const { rng, ctx } = env;
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  let x = R.x0;
  const widths = kind === 'zakkyo' ? [7, 11] : kind === 'machiya' ? [6, 8.5] : kind === 'ryokan' ? [14, 22] : kind === 'adobe' ? [8, 13] : [6.5, 10];
  const maxN = 8;
  let n = 0;
  while (R.x1 - x > widths[0] * 0.8 && n < maxN) {
    let bw = rng.range(widths[0], widths[1]);
    if (R.x1 - x - bw < widths[0]) bw = R.x1 - x;
    const gap = kind === 'zakkyo' || kind === 'machiya' ? rng.range(0.05, 0.35) : rng.range(0.6, 1.6);
    const sub = { x0: x, x1: Math.min(R.x1, x + bw), z0: R.z0, z1: R.z1 };
    let b;
    if (kind === 'zakkyo') b = rowZakkyo(env, sub);
    else if (kind === 'machiya') b = rowMachiya(env, sub);
    else if (kind === 'ryokan') b = planRyokan(env, sub);
    else if (kind === 'adobe') b = rowAdobe(env, sub);
    else if (kind === 'beachshop') b = rowShophouse(env, sub, true);
    else b = rowShophouse(env, sub, false);
    if (b) addB(env, b);
    x = sub.x1 + gap;
    n++;
  }
  // deep lots: something behind the row
  const used = Math.max(...env.plan.buildings.map((b) => b.parts[0].z1 - b.parts[0].z0), 0);
  const rest = D - used - 4;
  if (rest > 14) {
    const back = { x0: R.x0, x1: R.x1, z0: R.z0, z1: R.z0 + rest };
    if (kind === 'zakkyo' && ctx.density > 0.5) addB(env, planOffice(env, back, {}));
    else if (kind === 'machiya' && rest > 9) addB(env, planKura(env, back));
    else if (kind === 'shophouse' && rest > 16) planHouses(env, back, 'house', true);
    else if (kind === 'zakkyo') addB(env, planApartment(env, back));
  }
  void W;
}

function rowZakkyo(env, r) {
  const { rng, ctx } = env;
  const fac = rng.chance(0.5) ? facadeId('shop', rng.irange(1, 4)) : rng.chance(0.6) ? facadeId('office', rng.irange(1, 4)) : facadeId('apartment', rng.irange(1, 4));
  const M = m(env, fac);
  const bw = r.x1 - r.x0;
  const bd = Math.min(r.z1 - r.z0, rng.range(12, 20));
  const groundH = rng.range(3.6, 4.4);
  const neon = ctx.style === 'neon';
  const floors = Math.max(2, Math.round(rng.range(neon ? 4 : 3, neon ? 9 : 7) * (0.6 + ctx.density * 0.5)));
  const y1 = groundH + floors * M.floor;
  const z1 = r.z1 - rng.range(0, 0.4);
  const parts = [part(r.x0, z1 - bd, r.x1, z1, -1.2, y1, { fac, tint: tint(rng), facBase: groundH, parapet: rng.range(0.5, 1.2), wall: rng.pick(PALETTE.concrete), roofCol: rng.pick(PALETTE.roofFlat) })];
  const b = B('zakkyo', parts, { groundH, shops: true, vsign: neon ? rng.chance(0.85) : rng.chance(0.5), floorSigns: neon || rng.chance(0.5), neon, stairs: rng.chance(0.45) });
  b.groundH = groundH;
  void bw;
  return b;
}

function rowShophouse(env, r, beach) {
  const { rng, ctx } = env;
  const bd = Math.min(r.z1 - r.z0, rng.range(9, 14));
  const groundH = 3.4;
  const fl = beach ? rng.irange(0, 1) : rng.irange(1, 2);
  const fac = beach || rng.chance(0.5) ? facadeId('house', rng.irange(1, 4)) : facadeId('shop', rng.irange(1, 4));
  const M = m(env, fac);
  const y1 = groundH + fl * M.floor;
  const z1 = r.z1 - rng.range(0, 0.3);
  const pitched = rng.chance(beach ? 0.5 : 0.45);
  const colWall = beach ? env.rng.pick(PALETTE.beach) : env.rng.pick(PALETTE.plaster);
  const parts = [part(r.x0, z1 - bd, r.x1, z1, -1.2, y1, {
    fac: fl > 0 ? fac : -1, tint: tint(rng), facBase: groundH, wall: colWall,
    roof: pitched ? 'gable' : 'flat', ridgeX: true, roofH: pitched ? rng.range(1.6, 2.4) : 0, over: pitched ? 0.5 : 0,
    roofCol: pitched ? rng.pick(PALETTE.tileRoof) : rng.pick(PALETTE.roofFlat), parapet: pitched ? 0 : 0.6,
  })];
  const b = B(pitched ? 'shophouse' : 'shophouse_flat', parts, { groundH, shops: true, awning: rng.chance(0.75), beach });
  b.groundH = groundH;
  b.flatRoof = !pitched;
  void ctx;
  return b;
}

function rowMachiya(env, r) {
  const { rng } = env;
  const bd = Math.min(r.z1 - r.z0, rng.range(10, 15));
  const fac = facadeId('old', rng.irange(1, 2));
  const groundH = 3.0;
  const y1 = groundH + 2.5;
  const z1 = r.z1 - rng.range(0, 0.2);
  const parts = [part(r.x0, z1 - bd, r.x1, z1, -1.2, y1, {
    fac, tint: tint(rng), facBase: 0, wall: 0x5a4330, roof: 'gable', ridgeX: true, roofH: rng.range(1.8, 2.6), over: 0.6,
    roofCol: rng.pick(PALETTE.oldRoof),
  })];
  const b = B('machiya', parts, { groundH, shop: rng.chance(0.6), noren: rng.chance(0.6), lantern: rng.chance(0.5) });
  b.groundH = groundH;
  b.flatRoof = false;
  return b;
}

function planKura(env, r) {
  const { rng } = env;
  const bw = Math.min(r.x1 - r.x0 - 2, rng.range(6, 9));
  const bd = Math.min(r.z1 - r.z0 - 1, rng.range(6, 8));
  const x0 = r.x0 + rng.range(0.5, Math.max(0.6, r.x1 - r.x0 - bw - 0.5));
  const z0 = r.z0 + 0.5;
  const y1 = rng.range(5.5, 7);
  const parts = [part(x0, z0, x0 + bw, z0 + bd, -1.2, y1, { fac: -1, wall: 0xf1ede4, roof: 'gable', ridgeX: bw > bd, roofH: 2.2, over: 0.45, roofCol: 0x2f3338 })];
  const b = B('kura', parts, {});
  b.flatRoof = false;
  return b;
}

function rowAdobe(env, r) {
  const { rng } = env;
  const bd = Math.min(r.z1 - r.z0, rng.range(8, 13));
  const fl = rng.chance(0.3) ? 2 : 1;
  const y1 = 3.6 * fl;
  const z1 = r.z1 - rng.range(0, 2);
  const parts = [part(r.x0, z1 - bd, r.x1, z1, -1.2, y1, { fac: -1, wall: rng.pick(PALETTE.sand), parapet: rng.range(0.5, 1.0), roofCol: 0xb8a07a })];
  const b = B('adobe', parts, { porch: rng.chance(0.6), shops: true, groundH: 3.6 });
  b.groundH = 3.6;
  return b;
}

function planRyokan(env, r) {
  const { rng } = env;
  const fac = facadeId('old', rng.irange(1, 2));
  const W = r.x1 - r.x0;
  const D = r.z1 - r.z0;
  const bw = Math.min(W - 1, rng.range(14, 26));
  const bd = Math.min(D - 3, rng.range(10, 14));
  const x0 = (r.x0 + r.x1) * 0.5 - bw / 2;
  const z1 = r.z1 - 2.5;
  const fl = rng.irange(2, 3);
  const y1 = fl * 3.0;
  const parts = [part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, { fac, tint: tint(rng), facBase: 0, wall: 0x5d4632, roof: 'hip', roofH: rng.range(2.6, 3.6), over: 0.9, roofCol: rng.pick(PALETTE.oldRoof) })];
  const b = B('ryokan', parts, { groundH: 3, noren: true, lantern: true });
  b.groundH = 3;
  b.flatRoof = false;
  return b;
}

function planHouses(env, R, kind, back) {
  const { rng, ctx } = env;
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const plotW = kind === 'villa' ? rng.range(17, 24) : kind === 'beachhouse' ? rng.range(10, 14) : rng.range(9.5, 13);
  const n = Math.max(1, Math.round(W / plotW));
  const pw = W / n;
  const rows = !back && D > 30 && kind !== 'villa' ? 2 : 1;
  const pd = D / rows;
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < n; i++) {
      const r = { x0: R.x0 + i * pw, x1: R.x0 + (i + 1) * pw, z1: R.z1 - row * pd, z0: R.z1 - (row + 1) * pd };
      const b = kind === 'villa' ? planVilla(env, r) : planHouse(env, r, kind === 'beachhouse', row > 0 || back);
      if (b) addB(env, b);
    }
  }
  void ctx;
}

function planHouse(env, r, beach, backRow) {
  const { rng, ctx } = env;
  const fac = facadeId('house', rng.irange(1, 4));
  const M = m(env, fac);
  const pw = r.x1 - r.x0;
  const pd = r.z1 - r.z0;
  if (pw < 6 || pd < 7) return null;
  const front = backRow ? 1.2 : rng.range(2.2, 3.5);
  const carport = !backRow && pw > 10.5 && rng.chance(0.65);
  const hw = Math.min(pw - (carport ? 4.2 : 1.6), snap(rng.range(7, 9.5), M.bay * 0.5, 2));
  const hd = Math.min(pd - front - 1.2, rng.range(7, 9.5));
  if (hw < 4.5 || hd < 5) return null;
  const left = rng.chance(0.5);
  const x0 = carport ? (left ? r.x1 - 0.8 - hw : r.x0 + 0.8) : (r.x0 + r.x1) * 0.5 - hw / 2;
  const z1 = r.z1 - front;
  const floors = rng.chance(0.85) ? 2 : 1;
  const y1 = floors * M.floor + 0.3;
  const hip = rng.chance(0.4);
  const ridgeX = hw >= hd;
  const roofH = Math.min(hw, hd) * (hip ? rng.range(0.22, 0.3) : rng.range(0.26, 0.36));
  const walls = beach ? rng.pick(PALETTE.beach) : rng.pick(PALETTE.plaster);
  const parts = [part(x0, z1 - hd, x0 + hw, z1, -1.0, y1, {
    fac, tint: tint(rng) * (0.95 + rng.next() * 0.1), facBase: 0.3, wall: walls, roof: hip ? 'hip' : 'gable', ridgeX, roofH, over: 0.55,
    roofCol: rng.pick(PALETTE.tileRoof),
  })];
  const b = B('house', parts, {
    carport, carportLeft: !left, plot: r, wallFront: !backRow && rng.chance(0.8), beach, balcony: floors === 2 && rng.chance(0.55),
    garden: rng.chance(0.7),
  });
  b.flatRoof = false;
  b.door = { x: x0 + hw * (rng.chance(0.5) ? 0.3 : 0.7), z: z1 };
  void ctx;
  return b;
}

function planVilla(env, r) {
  const { rng } = env;
  const fac = rng.chance(0.5) ? facadeId('glass', rng.irange(1, 3)) : facadeId('house', rng.irange(1, 4));
  const pw = r.x1 - r.x0;
  const pd = r.z1 - r.z0;
  if (pw < 10 || pd < 12) return planHouse(env, r, false, false);
  const hw = Math.min(pw - 3, rng.range(12, 18));
  const hd = Math.min(pd - 7, rng.range(9, 13));
  const x0 = (r.x0 + r.x1) * 0.5 - hw / 2 + rng.range(-1, 1);
  const z1 = r.z1 - rng.range(4, 6);
  const wall = rng.pick([0xf2f0ea, 0xe9e4da, 0xdedbd4, 0x3a3d42]);
  const parts = [
    part(x0, z1 - hd, x0 + hw, z1, -1.2, 3.4, { fac: -1, wall, parapet: 0.3, roofCol: 0x9a968e }),
    part(x0 + rng.range(-1.5, 2), z1 - hd + rng.range(0, 2), x0 + hw * rng.range(0.55, 0.8), z1 + rng.range(-1, 1.5), 3.39, 6.8, { fac, tint: 1.05, facBase: 3.4, wall, parapet: 0.3, kind: 'upper', roofCol: 0x9a968e }),
  ];
  const b = B('villa', parts, { pool: pd - hd > 10 || rng.chance(0.5), plot: r, wallFront: true });
  b.flatRoof = true;
  return b;
}

function planWarehouse(env, R, o) {
  const { rng } = env;
  const fac = facadeId('industrial', rng.irange(1, 3));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  // barns stay modest; logistics warehouses fill most of the lot, leaving a truck apron in front
  // and (sometimes) a side yard for containers
  const bw = o.barn ? snap(Math.min(W - 2, rng.range(24, 60)), M.bay, 3) : snap(Math.min(W - 6, W * rng.range(0.6, 0.9)), M.bay, 3);
  const bd = o.barn ? snap(Math.min(D - 8, rng.range(18, 40)), M.bay, 3) : snap(Math.min(D - 14, Math.max(14, D * rng.range(0.55, 0.78))), M.bay, 3);
  const x0 = o.barn ? (R.x0 + R.x1) * 0.5 - bw / 2 : rng.chance(0.5) ? R.x0 + 2 : R.x1 - 2 - bw;
  const z1 = R.z1 - (o.barn ? rng.range(6, 9) : rng.range(10, 13));
  const y1 = o.barn ? rng.range(6, 8) : M.floor * rng.irange(2, 3);
  const pitched = o.barn || rng.chance(0.55);
  const clad = !o.barn && rng.chance(0.6);
  const colWall = o.barn ? rng.pick([0x8e3b2f, 0x6b4a33, 0x9a8f7d, 0x5f6d72]) : rng.pick(PALETTE.metalRoof);
  const parts = [part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, {
    fac: o.barn || clad ? -1 : fac, tint: tint(rng), facBase: 0, wall: colWall, roof: pitched ? 'gable' : 'flat', ridgeX: bw < bd ? false : true,
    roofH: pitched ? Math.min(bw, bd) * rng.range(0.07, 0.13) : 0, over: pitched ? 0.6 : 0, roofCol: rng.pick(PALETTE.metalRoof), parapet: pitched ? 0 : 0.8,
  })];
  const b = B(o.barn ? 'barn' : 'warehouse', parts, { docks: rng.irange(1, 4), shutters: true, sign: rng.chance(0.7), barn: !!o.barn, clad, yard: !o.barn, containers: rng.irange(0, 5) });
  b.flatRoof = !pitched;
  return b;
}

function planFactory(env, R) {
  const { rng } = env;
  const fac = facadeId('industrial', rng.irange(1, 3));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = snap(Math.min(W - 10, rng.range(30, 60)), M.bay, 3);
  const bd = snap(Math.min(D - 10, rng.range(24, 44)), M.bay, 3);
  const x0 = R.x0 + 2;
  const z1 = R.z1 - rng.range(6, 9);
  const y1 = rng.range(8, 11);
  const teeth = Math.max(2, Math.round(bd / 8));
  const hall = part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, { fac, tint: tint(rng), facBase: 0, wall: rng.pick(PALETTE.steel), roof: 'saw', roofH: 3.2, ridgeX: true, roofCol: 0x8d9497 });
  const b = B('factory', [hall], { teeth, chimney: rng.chance(0.75), tanks: rng.irange(0, 3), pipes: true });
  b.flatRoof = false;
  b.roofRel = y1;
  addB(env, b);
  // office annex on the side
  const ax0 = x0 + bw + 2;
  if (R.x1 - ax0 > 8) {
    const ofac = facadeId('office', rng.irange(1, 4));
    const OM = m(env, ofac);
    const aw = Math.min(R.x1 - ax0 - 0.5, snap(rng.range(10, 16), OM.bay, 3));
    const ad = Math.min(bd, snap(rng.range(10, 14), OM.bay, 3));
    const ay = 4.2 + rng.irange(1, 3) * OM.floor;
    const ab = B('office', [part(ax0, z1 - ad, ax0 + aw, z1, -1.2, ay, { fac: ofac, tint: tint(rng), facBase: 4.2, parapet: 0.8 })], { groundH: 4.2, shops: false, signs: 1 });
    ab.groundH = 4.2;
    addB(env, ab);
  }
}

function planGarage(env, R) {
  const { rng } = env;
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = Math.min(W - 1, 48);
  const bd = Math.min(D - 1, 44);
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  const z1 = R.z1 - 0.6;
  const decks = rng.irange(3, 5);
  const y1 = decks * 3.1;
  const b = B('garage', [part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, { fac: -1, wall: 0xc5c1b8, parapet: 1.1, roofCol: 0x6f706f })], { decks });
  b.flatRoof = true;
  return b;
}

function planSchool(env, R) {
  const { rng } = env;
  const fac = facadeId('apartment', rng.irange(1, 4));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = snap(Math.min(W - 4, 64), M.bay, 4);
  const bd = snap(Math.min(D * 0.4, 13), M.bay, 3);
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  const z0 = R.z0 + 1.5;
  const floors = rng.irange(3, 4);
  const y1 = 3.6 + (floors - 1) * M.floor;
  const parts = [part(x0, z0, x0 + bw, z0 + bd, -1.2, y1, { fac, tint: 1.08, facBase: 0, parapet: 1.1, wall: 0xe8e2d6 })];
  const b = B('school', parts, { yard: { x0: R.x0 + 1, x1: R.x1 - 1, z0: z0 + bd + 2, z1: R.z1 - 1 }, clock: true });
  b.groundH = 0;
  b.door = { x: x0 + bw / 2, z: z0 + bd };
  return b;
}

function planResort(env, R) {
  const { rng } = env;
  const fac = facadeId('apartment', rng.irange(1, 4));
  const M = m(env, fac);
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = snap(Math.min(W - 4, 54), M.bay, 4);
  const bd = snap(Math.min(D - 10, 15), M.bay, 3);
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  const z1 = R.z1 - 6;
  const floors = rng.irange(6, 14);
  const groundH = 5;
  const y1 = groundH + floors * M.floor;
  const parts = [part(x0, z1 - bd, x0 + bw, z1, -1.2, y1, { fac, tint: 1.1, facBase: groundH, parapet: 1.2, wall: 0xf4f1ea })];
  const b = B('resort', parts, { groundH, balconies: true, lobby: true, pool: true, signs: 1 });
  b.groundH = groundH;
  b.tall = y1 > 40;
  return b;
}

function planConstruction(env, R) {
  const { rng } = env;
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  const bw = Math.min(W - 6, 36);
  const bd = Math.min(D - 6, 30);
  const x0 = (R.x0 + R.x1) * 0.5 - bw / 2;
  const z0 = (R.z0 + R.z1) * 0.5 - bd / 2;
  const floors = rng.irange(3, 12);
  const y1 = floors * 3.6;
  const b = B('construction', [part(x0, z0, x0 + bw, z0 + bd, -1.2, y1, { fac: -1, wall: 0x9c9a94, kind: 'skeleton' })], {
    floors, crane: true, craneH: y1 + rng.range(18, 30), craneYaw: rng.range(0, Math.PI * 2), site: R,
  });
  b.flatRoof = true;
  b.tall = true;
  return b;
}

/** free(plan, part) → true when the footprint clears every building already in the plan (1 m gap) */
function free(plan, q) {
  for (const b of plan.buildings) {
    for (const p of b.parts) {
      if (Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) > -1 && Math.min(p.z1, q.z1) - Math.max(p.z0, q.z0) > -1) return false;
    }
  }
  return true;
}

function planFarm(env, R) {
  const { rng, plan } = env;
  const W = R.x1 - R.x0;
  const D = R.z1 - R.z0;
  // farmhouse near the front
  const hw = Math.min(W - 4, rng.range(10, 14));
  const hd = Math.min(D * 0.45, rng.range(8, 11));
  if (hw > 6 && hd > 6) {
    const x0 = R.x0 + 2;
    const z1 = R.z1 - 3;
    addB(env, (() => {
      const b = B('farmhouse', [part(x0, z1 - hd, x0 + hw, z1, -1.0, 3.2, {
        fac: facadeId('old', rng.irange(1, 2)), tint: 1.1, facBase: 0, wall: 0x6b5138, roof: 'hip', roofH: rng.range(3, 4.2), over: 0.9,
        roofCol: rng.chance(0.5) ? 0x6e5a3e : rng.pick(PALETTE.tileRoof),
      })], { noren: false });
      b.flatRoof = false;
      return b;
    })());
  }
  // barn
  if (W > 24 && D > 20) {
    const bw = Math.min(W * 0.4, rng.range(12, 18));
    const bd = Math.min(D * 0.4, rng.range(9, 14));
    const x0 = R.x1 - bw - 2;
    const z0 = R.z0 + 2;
    const b = B('barn', [part(x0, z0, x0 + bw, z0 + bd, -1.0, rng.range(5, 7), {
      fac: -1, wall: rng.pick([0x8e3b2f, 0x6b4a33, 0x7d6b55]), roof: 'gable', ridgeX: bw > bd, roofH: Math.min(bw, bd) * 0.35, over: 0.4, roofCol: rng.pick(PALETTE.metalRoof),
    })], { shutters: true, barn: true });
    b.flatRoof = false;
    if (free(plan, b.parts[0])) addB(env, b);
  }
  // greenhouses
  const gN = W > 30 ? rng.irange(1, 3) : 0;
  for (let i = 0; i < gN; i++) {
    const gw = 6;
    const gl = Math.min(D * 0.5, rng.range(14, 22));
    const x0 = R.x0 + 4 + i * (gw + 2.5);
    const z0 = R.z0 + 2;
    if (x0 + gw > R.x1 - 20) break;
    const b = B('greenhouse', [part(x0, z0, x0 + gw, z0 + gl, -0.3, 1.6, { fac: -1, wall: 0xdfe8e6, roof: 'vault', roofH: 2.2 })], {});
    b.flatRoof = false;
    if (free(plan, b.parts[0])) addB(env, b);
  }
  void plan;
}

export { Ctx };
