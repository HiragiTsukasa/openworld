// MUGEN CITY — shared helpers for the special vehicle models (vmodel module, stage 2): boats,
// aircraft, armour, hover car, UFO. Not a system. Builders live in models_boats.js, models_air.js,
// models_armor.js and models_special.js (dispatcher); all of them assemble Kit blueprints
// (modelkit.js) so every special vehicle shares the road vehicles' materials, skinning, lamps,
// damage, dirt and burnt-wreck shading.
//
// What this file adds on top of the Kit:
//   * geometry: airfoil panels (wings, fins, blades), superellipse fuselage lofts, boat hull lofts
//     with cockpits / decks, rotor-blur discs, track loops;
//   * per-instance extras created by instantiateSpecial(): a blur mesh (rotor / propeller discs,
//     one skinned draw call), an animated tread mesh (tracks), landing gear, control surfaces,
//     helm / handlebar / rudder animation, navigation lights, beacons and strobes, hover glow,
//     the UFO ring and tractor beam, wreck poses;
//   * an animator that runs once per rendered frame (from the scene-graph update, so it works
//     with any controller): blur from the rotation speed of rotor / propeller bones, tread scroll
//     and road-wheel spin from the vehicle's own motion, blinking lamps.
// Model space: +Z forward, +Y up, +X = the vehicle's LEFT, origin on the ground (boats: keel).

import * as THREE from 'three';
import { G } from '../../core/game.js';
import { LID, TONE, instantiateKit, clamp01, smooth } from './modelkit.js';

export const PI = Math.PI;
export const HALF = PI / 2;
export const TAU = PI * 2;
export const lerp = (a, b, t) => a + (b - a) * t;

/** lamp colours (sRGB) */
export const COL = {
  head: 0xfff1dc, tail: 0xff1c0e, red: 0xff2a1a, green: 0x1aff6a, white: 0xf4f8ff, amber: 0xffa21a,
  blue: 0x2a56ff, int: 0xffe2b0, dash: 0x9fe8ff, cyan: 0x2de2e6, pink: 0xff3d71, ufo: 0x9dffcf,
};

/** lamp channels repurposed by special vehicles (driven by the light hook / animator) */
export const CH = {
  NAV: LID.SIGN, // steady navigation lights (port red, starboard green, white tail / stern)
  GLOW: LID.DRL, // hover pads, UFO ring, thruster glow
  BEACON: LID.BEACON, // red anti-collision beacon (flashing)
  SEARCH: LID.HIGH, // searchlight / landing light beam / tractor beam
  STROBE: LID.AUX, // white wing-tip strobes (double flash)
};

/** extra lamp keys accepted by setLights on special models */
export const EXTRA_LIGHTS = { nav: false, strobe: false, beacon: false, search: false, beam: false, glow: null };

// =================================================================================================
// Geometry
// =================================================================================================

/** NACA-style thickness at chord fraction f (t = thickness ratio) */
function thick(f, t) {
  return 5 * t * (0.2969 * Math.sqrt(f) - 0.126 * f - 0.3516 * f * f + 0.2843 * f * f * f - 0.1036 * f * f * f * f);
}

/**
 * airfoil(s) → BufferGeometry of a tapered aerofoil panel spanning +x (root at x0, tip at x1).
 * s: {x0, x1, le0, le1 (leading-edge z), c0, c1 (chords), t0, t1 (thickness ratio), y0, y1 (chord
 * line height), n (points per surface), camber (fraction of chord), capRoot, capTip (default
 * true), round (tip rounding 0..1: tip chord shrinks over the last station)}
 * Chords run towards −z from the leading edge.
 */
export function airfoil(s) {
  const n = s.n || 6;
  const fr = [];
  for (let i = 0; i < n; i++) fr.push(0.5 - 0.5 * Math.cos((PI * i) / (n - 1)));
  // ring: upper TE → LE, lower LE → TE
  const ring = [];
  for (let i = n - 1; i >= 0; i--) ring.push([fr[i], 1]);
  for (let i = 1; i < n; i++) ring.push([fr[i], -1]);
  const RN = ring.length;
  const st = s.stations || [0, 1];
  const pos = [];
  const uv = [];
  const idx = [];
  const cam = s.camber || 0;
  const P = (t, r) => {
    const le = lerp(s.le0, s.le1, t);
    const c = lerp(s.c0, s.c1, t);
    const th = lerp(s.t0, s.t1 !== undefined ? s.t1 : s.t0, t);
    const y = lerp(s.y0 || 0, s.y1 !== undefined ? s.y1 : s.y0 || 0, t);
    const f = r[0];
    const yy = y + r[1] * thick(f, th) * c + cam * c * 4 * f * (1 - f);
    return [lerp(s.x0, s.x1, t), yy, le - f * c];
  };
  for (let j = 0; j < st.length; j++) {
    for (let i = 0; i < RN; i++) {
      const p = P(st[j], ring[i]);
      pos.push(p[0], p[1], p[2]);
      uv.push(ring[i][0], st[j]);
    }
  }
  for (let j = 0; j < st.length - 1; j++) {
    for (let i = 0; i < RN; i++) {
      const i1 = (i + 1) % RN;
      const a = j * RN + i;
      const b = j * RN + i1;
      const c = (j + 1) * RN + i1;
      const d = (j + 1) * RN + i;
      idx.push(a, b, c, a, c, d);
    }
  }
  const cap = (j, dir) => {
    const base = pos.length / 3;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < RN; i++) {
      const p = P(st[j], ring[i]);
      pos.push(p[0], p[1], p[2]);
      uv.push(ring[i][0], st[j]);
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    pos.push(cx / RN, cy / RN, cz / RN);
    uv.push(0.5, st[j]);
    const ci = base + RN;
    for (let i = 0; i < RN; i++) {
      const i1 = (i + 1) % RN;
      if (dir > 0) idx.push(ci, base + i1, base + i);
      else idx.push(ci, base + i, base + i1);
    }
  };
  if (s.capTip !== false) cap(st.length - 1, 1);
  if (s.capRoot) cap(0, -1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** flat ring (r0..r1) in the XZ plane facing +y; uv.x = angle turns × reps, uv.y = radius fraction */
export function ringGeo(r0, r1, seg, reps) {
  const pos = [];
  const uv = [];
  const nor = [];
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * TAU;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    pos.push(c * r0, 0, sn * r0, c * r1, 0, sn * r1);
    nor.push(0, 1, 0, 0, 1, 0);
    uv.push((i / seg) * reps, 0, (i / seg) * reps, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** lathe around Y from [[r, y]…] (bottom → top for outward normals) */
export function latheY(profile, seg, phiStart, phiLen) {
  const pts = [];
  for (let i = 0; i < profile.length; i++) pts.push(new THREE.Vector2(Math.max(0, profile[i][0]), profile[i][1]));
  return new THREE.LatheGeometry(pts, seg || 16, phiStart || 0, phiLen || TAU);
}

/** box at LOD0 with rounded edges, plain box at LOD1 (o.minor skips LOD1) */
export function lbox(k, slot, w, h, d, r, o) {
  k.rbox(slot, w, h, d, r, Object.assign({}, o, { only0: true }));
  if (!o || !o.minor) k.box(slot, w, h, d, Object.assign({}, o, { only1: true }));
}

/** lens quad facing yaw (0 = +z) with a bezel box behind it */
export function lens(k, x, y, z, w, h, yaw, lid, col, o) {
  const opt = o || {};
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  k.quad('light', w, h, { at: [x + sy * 0.006, y, z + cy * 0.006], rot: [opt.tilt || 0, yaw, 0], rect: opt.rect, lid, col, mirror: opt.mirror, bone: opt.bone, minor: opt.minor });
  if (!opt.noBezel) k.box('detail', w + 0.03, h + 0.03, 0.04, { at: [x - sy * 0.016, y, z - cy * 0.016], rot: [opt.tilt || 0, yaw, 0], sw: opt.bezel || 'satin', mirror: opt.mirror, bone: opt.bone, minor: true });
}

/** small round lamp (lens sphere) + additive halo */
export function bulb(k, x, y, z, r, lid, col, o) {
  const opt = o || {};
  k.sphere('light', r, r, r, { at: [x, y, z], lid, col, ws: k.lod ? 4 : 8, hs: k.lod ? 3 : 6, mirror: opt.mirror, bone: opt.bone, minor: opt.minor });
  if (opt.halo !== false) k.halo([x, y, z], opt.halo || r * 9, col, opt.alpha || 0.7, lid, opt.yaw || 0, { mirror: opt.mirror });
  if (opt.halo2) k.halo([x, y, z], opt.halo2, col, opt.alpha || 0.7, lid, (opt.yaw || 0) + HALF, { mirror: opt.mirror });
}

/** stanchion + rail helper: rail through pts at height, posts every `every` points */
export function rail(k, pts, r, o) {
  const opt = o || {};
  k.tube('detail', pts, r, { sw: opt.sw || 'chrome', seg: opt.seg || 5, mirror: opt.mirror, minor: opt.minor, bone: opt.bone });
  const every = opt.every || 2;
  for (let i = 0; i < pts.length; i += every) {
    const p = pts[i];
    const h = opt.post || 0.3;
    k.cyl('detail', r * 0.8, r * 0.8, h, { at: [p[0], p[1] - h / 2, p[2]], sw: opt.sw || 'chrome', seg: 5, mirror: opt.mirror, minor: true, bone: opt.bone });
  }
}

// -------------------------------------------------------------------------------------------------
// Fuselage loft (superellipse sections)
// -------------------------------------------------------------------------------------------------

/**
 * fuselage(k, F) — loft with sections between top(z) / bot(z), half width hw(z), widest at
 * yc(z) (default midway), superellipse exponent ex(z) (2 ellipse, 3–4 boxier).
 * Column c of C runs from the bottom centre (0) to the top centre (C − 1).
 * F: {zs, C, top, bot, hw, yc?, ex?, rules, creaseCols, creaseZ, rows1, cols1, capFront, capRear}
 */
export function fuselage(k, F) {
  const C = F.C || 13;
  k.loft({
    zs: F.zs,
    C,
    section(z, out) {
      fuseSection(F, z, C, out);
    },
    rules: F.rules,
    creaseCols: F.creaseCols,
    creaseZ: F.creaseZ,
    rows1: F.rows1,
    cols1: F.cols1,
    capFront: F.capFront,
    capRear: F.capRear,
  });
}

function fuseSection(F, z, C, out) {
  const top = F.top(z);
  const bot = F.bot(z);
  const hw = Math.max(0, F.hw(z));
  const yc = F.yc ? F.yc(z) : (top + bot) / 2;
  const e = 2 / (F.ex ? F.ex(z) : 2);
  for (let c = 0; c < C; c++) {
    const th = -HALF + (PI * c) / (C - 1);
    const s = Math.sin(th);
    const co = Math.cos(th);
    const x = hw * Math.pow(Math.abs(co), e);
    const sy = Math.pow(Math.abs(s), e);
    out[c][0] = c === 0 || c === C - 1 ? 0 : x;
    out[c][1] = s < 0 ? yc - (yc - bot) * sy : yc + (top - yc) * sy;
  }
}

/** point on a fuselage surface at (z, column fraction u 0 bottom … 1 top), left side (+x) */
export function fusePoint(F, z, u, out) {
  const C = 64;
  const tmp = fusePoint.tmp || (fusePoint.tmp = Array.from({ length: C }, () => [0, 0]));
  fuseSection(F, z, C, tmp);
  const f = clamp01(u) * (C - 1);
  const i = Math.min(C - 2, Math.floor(f));
  const t = f - i;
  out[0] = lerp(tmp[i][0], tmp[i + 1][0], t);
  out[1] = lerp(tmp[i][1], tmp[i + 1][1], t);
  out[2] = z;
  return out;
}

/** convex hull points of a fuselage (a few stations × 8 directions) */
export function fuseHull(F, zs) {
  const pts = [];
  const tmp = Array.from({ length: 9 }, () => [0, 0]);
  for (let i = 0; i < zs.length; i++) {
    fuseSection(F, zs[i], 9, tmp);
    for (let c = 0; c < 9; c++) {
      pts.push(tmp[c][0], tmp[c][1], zs[i]);
      if (tmp[c][0] > 0.01) pts.push(-tmp[c][0], tmp[c][1], zs[i]);
    }
  }
  return pts;
}

// -------------------------------------------------------------------------------------------------
// Boat hull loft
// -------------------------------------------------------------------------------------------------

/**
 * boatHull(k, H) — V hull + gunwale + deck with cockpit wells, lofted from stations.
 * H: {zs (stations rear → bow), beam(z) half beam at the sheer, chine(z) half width of the chine,
 *     keel(z), chineY(z), sheer(z), deck(z) (crown height outside wells), gw (gunwale width),
 *     gwH (gunwale cap height above the sheer), boot (boot-stripe top y), wells:[{z0, z1, floor, inset}],
 *     sw:{rub, gunwale, wall, floor, deck}, rules (prepended), rows1, flare (0..1)}
 * Columns: 0 keel, 1 bottom, 2 chine, 3 spray rail, 4 boot top, 5 topsides, 6 sheer, 7 rub rail top,
 * 8 gunwale inner, 9 deck edge / cockpit floor edge, 10 centre.
 */
export function boatHull(k, H) {
  const sw = Object.assign({ rub: 'satin', gunwale: 'white', wall: 'white', floor: 'grey', deck: 'white' }, H.sw || {});
  const base = [
    { z0: -99, z1: 99, c0: 0, c1: 3, slot: 'paint', tone: TONE.P2 },
    { z0: -99, z1: 99, c0: 3, c1: 4, slot: 'paint', tone: TONE.P3 },
    { z0: -99, z1: 99, c0: 4, c1: 6, slot: 'paint', tone: TONE.P1 },
    { z0: -99, z1: 99, c0: 6, c1: 7, slot: 'detail', sw: sw.rub },
    { z0: -99, z1: 99, c0: 7, c1: 8, slot: 'detail', sw: sw.gunwale },
    { z0: -99, z1: 99, c0: 8, c1: 9, slot: 'detail', sw: sw.wall },
    { z0: -99, z1: 99, c0: 9, c1: 10, slot: 'detail', sw: sw.floor },
  ];
  const wells = H.wells || [];
  const inWell = (z) => {
    for (let i = 0; i < wells.length; i++) if (z >= wells[i].z0 - 1e-6 && z <= wells[i].z1 + 1e-6) return wells[i];
    return null;
  };
  // deck crown outside wells: split the floor rule by z ranges
  const deckRules = [];
  const zs = H.zs;
  const zMin = zs[0];
  const zMax = zs[zs.length - 1];
  let prev = zMin - 1;
  const sorted = wells.slice().sort((a, b) => a.z0 - b.z0);
  for (let i = 0; i < sorted.length; i++) {
    deckRules.push({ z0: prev, z1: sorted[i].z0 - 1e-3, c0: 8, c1: 10, slot: 'detail', sw: sw.deck });
    prev = sorted[i].z1 + 1e-3;
  }
  deckRules.push({ z0: prev, z1: zMax + 1, c0: 8, c1: 10, slot: 'detail', sw: sw.deck });
  const allRules = (H.rules || []).concat(deckRules, base);
  const flare = H.flare !== undefined ? H.flare : 0.75;
  const gwH = H.gwH !== undefined ? H.gwH : 0.05;
  const gw = H.gw || 0.14;
  k.loft({
    zs,
    C: 11,
    section(z, out) {
      hullSection(H, z, out, inWell(z), flare, gw, gwH);
    },
    rules: allRules,
    creaseCols: [2, 3, 6, 7, 8, 9],
    creaseZ: H.creaseZ,
    rows1: H.rows1,
    cols1: [0, 2, 3, 4, 6, 7, 8, 9, 10],
    capFront: false,
    capRear: true,
  });
}

function hullSection(H, z, out, well, flare, gw, gwH) {
  const b = Math.max(0, H.beam(z));
  const ch = Math.max(0, Math.min(b, H.chine(z)));
  const ky = H.keel(z);
  const cy = Math.max(ky + 0.01, H.chineY(z));
  const sy = Math.max(cy + 0.02, H.sheer(z));
  const rail = Math.min(0.05, ch * 0.08);
  const xr = Math.min(b, ch + rail);
  const yr = cy + 0.012;
  const sideX = (y) => {
    const t = clamp01((y - yr) / Math.max(1e-3, sy - yr));
    return xr + (b - xr) * Math.pow(t, flare);
  };
  const boot = Math.min(sy - 0.04, Math.max(yr + 0.03, H.boot !== undefined ? H.boot : yr + 0.12));
  const mid = (boot + sy) * 0.5;
  out[0][0] = 0;
  out[0][1] = ky;
  out[1][0] = ch * 0.5;
  out[1][1] = lerp(ky, cy, 0.5) + 0.02 * Math.min(1, ch);
  out[2][0] = ch;
  out[2][1] = cy;
  out[3][0] = xr;
  out[3][1] = yr;
  out[4][0] = sideX(boot);
  out[4][1] = boot;
  out[5][0] = sideX(mid);
  out[5][1] = mid;
  out[6][0] = b;
  out[6][1] = sy;
  const top = sy + gwH;
  const inner = Math.max(0, b - gw);
  out[7][0] = Math.max(0, b - 0.02);
  out[7][1] = top;
  out[8][0] = inner;
  out[8][1] = top;
  if (well) {
    const fl = Math.min(top - 0.05, well.floor);
    const ins = well.inset || 0;
    out[8][0] = Math.max(0, inner - ins);
    out[9][0] = Math.max(0, inner - ins - 0.03);
    out[9][1] = fl;
    out[10][0] = 0;
    out[10][1] = fl;
  } else {
    const d = Math.max(top, H.deck ? H.deck(z) : top);
    out[9][0] = Math.max(0, inner - 0.01);
    out[9][1] = top - 0.004;
    out[10][0] = 0;
    out[10][1] = d;
  }
}

/** convex hull points of a boat hull (keel, chine, sheer at a few stations) */
export function hullPoints(H, zs) {
  const pts = [];
  const tmp = Array.from({ length: 11 }, () => [0, 0]);
  for (let i = 0; i < zs.length; i++) {
    hullSection(H, zs[i], tmp, null, H.flare !== undefined ? H.flare : 0.75, H.gw || 0.14, H.gwH !== undefined ? H.gwH : 0.05);
    for (const c of [0, 2, 6, 7]) {
      pts.push(tmp[c][0], tmp[c][1], zs[i]);
      if (tmp[c][0] > 0.01) pts.push(-tmp[c][0], tmp[c][1], zs[i]);
    }
  }
  return pts;
}

/** half beam of a hull at height y (for placing parts on the topsides) */
export function hullHalfWidth(H, z, y) {
  const tmp = Array.from({ length: 11 }, () => [0, 0]);
  hullSection(H, z, tmp, null, H.flare !== undefined ? H.flare : 0.75, H.gw || 0.14, H.gwH !== undefined ? H.gwH : 0.05);
  for (let c = 0; c < 6; c++) {
    if (y >= tmp[c][1] && y <= tmp[c + 1][1]) {
      const t = (y - tmp[c][1]) / Math.max(1e-6, tmp[c + 1][1] - tmp[c][1]);
      return lerp(tmp[c][0], tmp[c + 1][0], t);
    }
  }
  return tmp[6][0];
}

/** smooth curve through [[z, v]…] (piecewise cubic Hermite, monotone in z) */
export function spline(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0]);
  const n = p.length;
  const m = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (i === 0) m[i] = (p[1][1] - p[0][1]) / (p[1][0] - p[0][0]);
    else if (i === n - 1) m[i] = (p[n - 1][1] - p[n - 2][1]) / (p[n - 1][0] - p[n - 2][0]);
    else {
      const d0 = (p[i][1] - p[i - 1][1]) / (p[i][0] - p[i - 1][0]);
      const d1 = (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]);
      m[i] = d0 * d1 <= 0 ? 0 : (2 * d0 * d1) / (d0 + d1);
    }
  }
  return (z) => {
    if (z <= p[0][0]) return p[0][1];
    if (z >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (i < n - 2 && z > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0];
    const t = (z - p[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

/** stations: evenly spaced from z0 to z1 plus extra values, sorted, deduplicated */
export function stations(z0, z1, n, extra) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(lerp(z0, z1, i / n));
  if (extra) for (let i = 0; i < extra.length; i++) if (extra[i] > z0 && extra[i] < z1) out.push(extra[i]);
  out.sort((a, b) => a - b);
  const res = [];
  for (let i = 0; i < out.length; i++) if (!res.length || out[i] - res[res.length - 1] > 1e-3) res.push(out[i]);
  return res;
}

/** every other station (+ the ends and `keep` values) for LOD1 lofts */
export function rowsHalf(zs, keep) {
  const r = [];
  for (let i = 0; i < zs.length; i++) {
    const kept = keep && keep.some((v) => Math.abs(v - zs[i]) < 1e-3);
    if (i === 0 || i === zs.length - 1 || i % 2 === 0 || kept) r.push(i);
  }
  return r;
}

// -------------------------------------------------------------------------------------------------
// Tracks
// -------------------------------------------------------------------------------------------------

/**
 * trackLoop(path [[z, y]…] closed loop, x, width, uOffset, pitch) → band geometry (both tracks are
 * merged by the caller); uv.x = uOffset + across (0..1), uv.y = arc length / pitch.
 */
export function trackBand(path, x, width, u0, pitch) {
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const n = path.length;
  // signed area for outward normals
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = path[i];
    const b = path[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area > 0 ? 1 : -1;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const p = path[i % n];
    const pp = path[(i - 1 + n) % n];
    const pn = path[(i + 1) % n];
    if (i > 0) s += Math.hypot(p[0] - pp[0], p[1] - pp[1]);
    let tz = pn[0] - pp[0];
    let ty = pn[1] - pp[1];
    const l = Math.hypot(tz, ty) || 1;
    tz /= l;
    ty /= l;
    // outward normal in (z, y)
    const nz = ty * sgn;
    const ny = -tz * sgn;
    for (let k = 0; k < 2; k++) {
      pos.push(x + (k ? -width / 2 : width / 2), p[1], p[0]);
      nor.push(0, ny, nz);
      uv.push(u0 + k, s / pitch);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** closed track path around wheels [{z, y, r}] (z ascending, rear → front) + top return run */
export function trackPath(wheels, topY, segs) {
  const out = [];
  const sg = segs || 6;
  const rear = wheels[0];
  const front = wheels[wheels.length - 1];
  // bottom run (ground contact: road wheels bottoms)
  const bottom = wheels.slice(1, -1);
  // front arc: from bottom of the front wheel up around to its top
  out.push([rear.z, rear.y - rear.r]);
  for (let i = 0; i < bottom.length; i++) out.push([bottom[i].z, bottom[i].y - bottom[i].r]);
  for (let k = 0; k <= sg; k++) {
    const a = -HALF + (k / sg) * PI;
    out.push([front.z + Math.cos(a) * front.r, front.y + Math.sin(a) * front.r]);
  }
  out.push([lerp(front.z, rear.z, 0.33), topY]);
  out.push([lerp(front.z, rear.z, 0.66), topY]);
  for (let k = 0; k <= sg; k++) {
    const a = HALF + (k / sg) * PI;
    out.push([rear.z + Math.cos(a) * rear.r, rear.y + Math.sin(a) * rear.r]);
  }
  // drop duplicate closing point
  const last = out[out.length - 1];
  if (Math.hypot(last[0] - out[0][0], last[1] - out[0][1]) < 1e-3) out.pop();
  return out;
}

// =================================================================================================
// Shared textures / materials for per-instance extras
// =================================================================================================

const TEX = { blur: null, tread: null };

function canvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

/** rotor / propeller blur: soft blade streaks (u = angle, repeats per blade), tip ring at v ≈ 1 */
function blurTexture() {
  if (TEX.blur) return TEX.blur;
  const w = 128;
  const h = 64;
  const cv = canvas(w, h);
  const c = cv.getContext('2d');
  const img = c.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // radius fraction
    for (let x = 0; x < w; x++) {
      const u = x / w;
      // one blade per texture repeat: a soft streak trailing the blade
      const d = u < 0.5 ? u : 1 - u;
      const streak = Math.exp(-d * d * 60) * 0.55 + Math.exp(-u * 9) * 0.35;
      let a = 0.12 + 0.45 * streak * (0.35 + 0.65 * v);
      let r = 28;
      let g = 30;
      let b = 34;
      if (v > 0.93) {
        // painted tips: a faint pale ring
        a = Math.max(a, 0.22);
        r = 210;
        g = 196;
        b = 120;
      }
      a *= smooth(0.0, 0.12, v);
      const i = (y * w + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  c.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.flipY = false; // canvas row 0 = hub (uv.y 0)
  t.name = 'vehicle_blur';
  TEX.blur = t;
  return t;
}

/** track links: steel shoes with grousers (v = along the track, 4 links per repeat) */
function treadTexture() {
  if (TEX.tread) return TEX.tread;
  const w = 64;
  const h = 128;
  const cv = canvas(w, h);
  const c = cv.getContext('2d');
  c.fillStyle = '#1c1d1f';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 4; i++) {
    const y0 = i * 32;
    const gr = c.createLinearGradient(0, y0, 0, y0 + 26);
    gr.addColorStop(0, '#4a4c50');
    gr.addColorStop(0.45, '#2e3033');
    gr.addColorStop(1, '#232426');
    c.fillStyle = gr;
    c.fillRect(2, y0 + 2, w - 4, 26);
    // grouser bar
    c.fillStyle = '#5c5f63';
    c.fillRect(4, y0 + 10, w - 8, 5);
    // centre guide horn + pins
    c.fillStyle = '#121314';
    c.fillRect(w / 2 - 5, y0 + 4, 10, 20);
    c.fillStyle = '#6d7075';
    c.fillRect(0, y0 + 28, w, 3);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.name = 'vehicle_tread';
  TEX.tread = t;
  return t;
}

function blurMaterial(uBlur) {
  const m = new THREE.MeshStandardMaterial({ map: blurTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.2 });
  m.userData.uBlur = { value: uBlur };
  m.onBeforeCompile = function (shader) {
    shader.uniforms.uBlur = this.userData.uBlur;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float bid;\nuniform float uBlur[4];\nvarying float vBlur;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlur = uBlur[int(bid + 0.5)];');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBlur;')
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vBlur;\nif (diffuseColor.a < 0.004) discard;');
  };
  m.customProgramCacheKey = () => 'vmodel-blur-v1';
  m.name = 'vmodel:blur';
  return m;
}

function treadMaterial(uTrack) {
  const m = new THREE.MeshStandardMaterial({ map: treadTexture(), roughness: 0.78, metalness: 0.55, side: THREE.DoubleSide });
  m.userData.uTrack = { value: uTrack };
  m.userData.uBurn = { value: 0 };
  m.onBeforeCompile = function (shader) {
    shader.uniforms.uTrack = this.userData.uTrack;
    shader.uniforms.uBurn = this.userData.uBurn;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uTrack;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv.y += uv.x > 1.5 ? uTrack.y : uTrack.x;\n#endif');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uBurn;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= 1.0 - uBurn * 0.55;');
  };
  m.customProgramCacheKey = () => 'vmodel-tread-v1';
  m.name = 'vmodel:tread';
  return m;
}

// =================================================================================================
// Blueprint extras (sx) — collected by builders, consumed by instantiateSpecial
// =================================================================================================

/**
 * newSx() → extras record a builder fills next to the Kit:
 *   waterline, buoyancy [[x,y,z]…], muzzle [x,y,z], spinners [{bone, axis, blades, disc, rate}],
 *   discs [{bone, axis ('y' rotor | 'z' propeller | 'x' tail rotor), at [x,y,z], r0, r1, reps}],
 *   tracks {track, sides:[{x, path, width}], wheels:[{bone, r, side}], pitch},
 *   gear [{bone, axis, angle}], surfaces {aileron:[{bone, sign, max}], elevator, rudder, flaps},
 *   steer [{bone, axis, max}] (helm wheels, outboards, rudders, handlebars, nozzles),
 *   wreck [{bone, rot:[x,y,z]|null, hide}], ring {bone, speed}, beam bone name
 */
export function newSx() {
  return { spinners: [], discs: [], gear: [], surfaces: { aileron: [], elevator: [], rudder: [], flaps: [] }, steer: [], wreck: [], hover: false, beacon: false, strobe: false, nav: false };
}

/** blur geometry (all discs in one skinned geometry; bone indices are local to the disc skeleton) */
function buildBlurGeo(discs) {
  const parts = [];
  for (let i = 0; i < discs.length; i++) {
    const d = discs[i];
    const g = ringGeo(d.r0, d.r1, d.seg || 40, d.reps || 2);
    if (d.axis === 'z') g.rotateX(HALF);
    else if (d.axis === 'x') g.rotateZ(HALF);
    g.translate(d.at[0], d.at[1], d.at[2]);
    const n = g.attributes.position.count;
    const si = new Uint16Array(n * 4);
    const swt = new Float32Array(n * 4);
    const bid = new Float32Array(n);
    for (let v = 0; v < n; v++) {
      si[v * 4] = i;
      swt[v * 4] = 1;
      bid[v] = Math.min(3, i);
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(swt, 4));
    g.setAttribute('bid', new THREE.BufferAttribute(bid, 1));
    parts.push(g);
  }
  // merge by hand (same attribute layout)
  let nv = 0;
  let ni = 0;
  for (const g of parts) {
    nv += g.attributes.position.count;
    ni += g.index.count;
  }
  const out = new THREE.BufferGeometry();
  const names = { position: 3, normal: 3, uv: 2, skinIndex: 4, skinWeight: 4, bid: 1 };
  for (const name in names) {
    const sz = names[name];
    const arr = name === 'skinIndex' ? new Uint16Array(nv * sz) : new Float32Array(nv * sz);
    let o = 0;
    for (const g of parts) {
      arr.set(g.attributes[name].array, o);
      o += g.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, sz));
  }
  const idx = new Uint16Array(ni);
  let o = 0;
  let base = 0;
  for (const g of parts) {
    const a = g.index.array;
    for (let i = 0; i < a.length; i++) idx[o + i] = a[i] + base;
    o += a.length;
    base += g.attributes.position.count;
    g.dispose();
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.name = 'vmodel:blur';
  return out;
}

function buildTreadGeo(tr) {
  const geos = [];
  for (let i = 0; i < tr.sides.length; i++) {
    const s = tr.sides[i];
    geos.push(trackBand(s.path, s.x, s.width, s.x > 0 ? 0 : 2, tr.pitch * 4));
  }
  let nv = 0;
  let ni = 0;
  for (const g of geos) {
    nv += g.attributes.position.count;
    ni += g.index.count;
  }
  const out = new THREE.BufferGeometry();
  for (const [name, sz] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    const arr = new Float32Array(nv * sz);
    let o = 0;
    for (const g of geos) {
      arr.set(g.attributes[name].array, o);
      o += g.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, sz));
  }
  const idx = new Uint16Array(ni);
  let o = 0;
  let base = 0;
  for (const g of geos) {
    const a = g.index.array;
    for (let i = 0; i < a.length; i++) idx[o + i] = a[i] + base;
    o += a.length;
    base += g.attributes.position.count;
    g.dispose();
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.name = 'vmodel:tread';
  return out;
}

/**
 * finishSpecial(k, sx) → blueprint: Kit.finish() + extras, light hook, extra lamp keys and the
 * shared geometries of the per-instance extras (blur discs, tread).
 */
export function finishSpecial(k, sx) {
  const bp = k.finish();
  bp.sx = sx;
  bp.extraLights = EXTRA_LIGHTS;
  bp.lightHook = lightHook;
  if (sx.discs.length) bp.sx.blurGeo = buildBlurGeo(sx.discs);
  if (sx.tracks && k.lod === 0) bp.sx.treadGeo = buildTreadGeo(sx.tracks);
  return bp;
}

/** recomputes the special channels (bp.lightHook, called at the end of model.setLights) */
function lightHook(lights, uL, model) {
  const st = model._sx;
  if (!st) return false;
  const sx = st.sx;
  const alive = !model.burnt;
  const engine = st.engine;
  const nav = alive && (sx.nav || sx.beacon) && (lights.nav || lights.head || lights.tail || engine);
  uL[CH.NAV] = nav ? 1 : 0;
  uL[CH.BEACON] = alive && sx.beacon && (engine || lights.beacon) ? st.beaconOn : 0;
  uL[CH.STROBE] = alive && sx.strobe && (engine || lights.strobe) ? st.strobeOn : 0;
  let glow = 0;
  if (alive && sx.hover) glow = typeof lights.glow === 'number' ? clamp01(lights.glow) : (engine ? 1 : 0.3) * st.pulse;
  uL[CH.GLOW] = glow;
  const search = alive && (lights.search || lights.beam || (sx.searchHead && lights.head));
  uL[CH.SEARCH] = search ? 1 : 0;
  // aircraft / boats have no brake or reverse lamps: keep the tail channel at the tail level
  if (sx.noBrake) uL[LID.TAIL] = lights.tail ? 0.6 : 0;
  return nav || uL[CH.BEACON] > 0.05 || uL[CH.STROBE] > 0.05 || glow > 0.05 || search;
}

// =================================================================================================
// Instantiation
// =================================================================================================

const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const EMPTY = {};

function findVehicle(model) {
  const list = G.vehicles && G.vehicles.list;
  if (!list) return null;
  for (let i = 0; i < list.length; i++) if (list[i] && list[i].model === model) return list[i];
  return null;
}

function wrapAngle(a) {
  a = a % TAU;
  if (a > PI) a -= TAU;
  else if (a < -PI) a += TAU;
  return a;
}

/**
 * instantiateSpecial(bp, opts) → model (instantiateKit + the special API):
 *   waterline, buoyancyPoints, muzzle, parts.gear[], parts.ailerons/elevator/rudder/flaps[],
 *   setGear(down 0..1), setSurfaces({aileron, elevator, rudder, flaps}), setInputs({steer,
 *   throttle, pitch, roll, yaw}), setSpin(name, radPerSec | null), setTracks(leftM, rightM),
 *   setBeam(on), blur {name: 0..1} (read-only)
 */
export function instantiateSpecial(bp, opts) {
  const model = instantiateKit(bp, opts);
  const sx = bp.sx || newSx();
  const group = model.group;
  const byName = (n) => (n ? group.getObjectByName(n) : null);
  const st = {
    sx,
    engine: false,
    beaconOn: 0,
    strobeOn: 0,
    pulse: 1,
    frame: -1,
    now: -1,
    veh: null,
    nextLookup: 0,
    inputs: { steer: 0, throttle: 0, pitch: 0, roll: 0, yaw: 0, t: -10 },
    surf: { aileron: 0, elevator: 0, rudder: 0, flaps: 0 },
    surfManual: -10,
    gearDown: 1,
    lastPos: new THREE.Vector3(),
    lastYaw: 0,
    hasPos: false,
    tracksManual: -10,
    wrecked: false,
  };
  model._sx = st;
  const extras = { meshes: [], mats: [], geos: [] };

  // ---- data fields ----
  if (sx.waterline !== undefined) model.waterline = sx.waterline;
  model.buoyancyPoints = (sx.buoyancy || []).map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  if (sx.muzzle) model.muzzle = sx.muzzle.slice();
  model.thrusters = (sx.thrusters || []).map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  model.parts.buoyancyPoints = model.buoyancyPoints;

  // ---- spinners + blur discs ----
  const spinners = sx.spinners.map((s) => ({ bone: byName(s.bone), axis: s.axis || 'y', blades: byName(s.blades), disc: s.disc, last: 0, level: 0, manual: null, name: s.name || s.bone, angle: 0, first: true }));
  const uBlur = new Float32Array(4);
  model.blur = {};
  let blurMesh = null;
  if (sx.blurGeo && sx.discs.length) {
    const bones = sx.discs.map((d) => byName(d.bone) || group);
    const inv = sx.discs.map((d) => {
      const bi = bp.bones.findIndex((b) => b.name === d.bone);
      return bi >= 0 ? bp.inverses[bi].clone() : new THREE.Matrix4();
    });
    const skel = new THREE.Skeleton(bones, inv);
    const mat = blurMaterial(uBlur);
    blurMesh = new THREE.SkinnedMesh(sx.blurGeo, mat);
    blurMesh.bind(skel, new THREE.Matrix4());
    blurMesh.frustumCulled = false;
    blurMesh.castShadow = false;
    blurMesh.receiveShadow = false;
    blurMesh.renderOrder = 4;
    blurMesh.visible = false;
    blurMesh.name = 'blur';
    group.add(blurMesh);
    extras.meshes.push(blurMesh);
    extras.mats.push(mat);
    extras.skel = skel;
    model.parts.blur = blurMesh;
  }

  // ---- tracks ----
  const uTrack = new THREE.Vector2();
  let treadMesh = null;
  const trackWheels = [];
  if (sx.tracks) {
    for (const w of sx.tracks.wheels) {
      const b = byName(w.bone);
      if (b) trackWheels.push({ bone: b, r: w.r, side: w.side });
    }
    if (sx.treadGeo) {
      const mat = treadMaterial(uTrack);
      treadMesh = new THREE.Mesh(sx.treadGeo, mat);
      treadMesh.castShadow = true;
      treadMesh.receiveShadow = true;
      treadMesh.name = 'tread';
      group.add(treadMesh);
      extras.meshes.push(treadMesh);
      extras.mats.push(mat);
      model.parts.tread = treadMesh;
    }
  }
  const tracks = { left: 0, right: 0 };
  model.tracks = tracks;

  // ---- gear / surfaces / steer ----
  const gear = sx.gear.map((g) => ({ bone: byName(g.bone), axis: g.axis, angle: g.angle, base: 0, slide: g.slide || 0, baseY: 0 }));
  for (const g of gear) {
    if (g.bone) {
      g.base = g.bone.rotation[g.axis];
      g.baseY = g.bone.position.y;
    }
  }
  model.parts.gear = gear.map((g) => g.bone).filter(Boolean);
  const surfaces = {};
  for (const key of ['aileron', 'elevator', 'rudder', 'flaps']) {
    surfaces[key] = (sx.surfaces[key] || []).map((s) => {
      const b = byName(s.bone);
      if (b && s.order) b.rotation.setFromQuaternion(b.quaternion, s.order);
      return { bone: b, sign: s.sign || 1, max: s.max || 0.35, axis: s.axis || 'x', base: b ? b.rotation[s.axis || 'x'] : 0 };
    });
  }
  model.parts.ailerons = surfaces.aileron.map((s) => s.bone).filter(Boolean);
  model.parts.elevator = surfaces.elevator.map((s) => s.bone).filter(Boolean);
  model.parts.rudder = surfaces.rudder.map((s) => s.bone).filter(Boolean);
  model.parts.flaps = surfaces.flaps.map((s) => s.bone).filter(Boolean);
  const steers = sx.steer.map((s) => {
    const b = byName(s.bone);
    return { bone: b, axis: s.axis || 'y', max: s.max || 0.5, base: b ? b.rotation[s.axis || 'y'] : 0, input: s.input || 'steer' };
  });
  const wreck = sx.wreck.map((w) => {
    const b = byName(w.bone);
    return { bone: b, rot: w.rot, hide: !!w.hide, base: b ? b.rotation.clone() : null };
  });
  const ring = sx.ring ? { bone: byName(sx.ring.bone), speed: sx.ring.speed || 1.2 } : null;
  if (sx.muzzleBone) model.parts.muzzle = model.parts[sx.muzzleBone] || model.parts.muzzle;

  function applySurfaces() {
    for (const key in surfaces) {
      const list = surfaces[key];
      const v = st.surf[key];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.bone) s.bone.rotation[s.axis] = s.base + v * s.max * s.sign;
      }
    }
  }

  function setGear(down) {
    const d = typeof down === 'number' && down === down ? clamp01(down) : down ? 1 : 0;
    st.gearDown = d;
    const up = 1 - d;
    for (let i = 0; i < gear.length; i++) {
      const g = gear[i];
      if (!g.bone) continue;
      if (g.axis === 'slide') g.bone.position.y = g.baseY + up * g.slide;
      else g.bone.rotation[g.axis] = g.base + up * g.angle;
    }
    model.gearDown = d;
  }
  model.gearDown = 1;
  model.setGear = setGear;
  model.parts.gearState = undefined;

  model.setSurfaces = function setSurfaces(s) {
    if (!s) return;
    for (const k in st.surf) if (typeof s[k] === 'number' && s[k] === s[k]) st.surf[k] = Math.max(-1, Math.min(1, s[k]));
    st.surfManual = st.now;
    applySurfaces();
  };
  model.setInputs = function setInputs(s) {
    if (!s) return;
    const I = st.inputs;
    for (const k of ['steer', 'throttle', 'pitch', 'roll', 'yaw']) if (typeof s[k] === 'number' && s[k] === s[k]) I[k] = Math.max(-1, Math.min(1, s[k]));
    I.t = st.now;
  };
  model.setSpin = function setSpin(name, rate) {
    for (let i = 0; i < spinners.length; i++) if (spinners[i].name === name || name === 'all') spinners[i].manual = typeof rate === 'number' ? rate : null;
  };
  model.setTracks = function setTracks(l, r) {
    tracks.left = Number(l) || 0;
    tracks.right = Number(r) || 0;
    st.tracksManual = st.now;
    applyTracks(0, 0);
  };
  model.setBeam = function setBeam(on) {
    model.setLights({ beam: !!on });
  };
  let lastL = 0;
  let lastR = 0;
  function applyTracks() {
    const pitch = sx.tracks ? sx.tracks.pitch * 4 : 1;
    uTrack.set(-tracks.left / pitch, -tracks.right / pitch);
    const dl = tracks.left - lastL;
    const dr = tracks.right - lastR;
    lastL = tracks.left;
    lastR = tracks.right;
    for (let i = 0; i < trackWheels.length; i++) {
      const w = trackWheels[i];
      w.bone.rotation.x += (w.side > 0 ? dl : dr) / w.r;
    }
  }

  // ---- animator (runs once per rendered frame from the scene-graph update) ----
  function tick() {
    const T = G.time;
    const f = T ? T.frame : 0;
    if (f === st.frame) return;
    st.frame = f;
    const now = T ? T.now : performance.now() / 1000;
    let dt = st.now < 0 ? 0 : now - st.now;
    st.now = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.5) dt = 0.5;
    // owning vehicle (documented fields only: driver, controls are optional)
    let veh = st.veh;
    if (veh && veh.model !== model) veh = st.veh = null;
    if (!veh && f >= st.nextLookup) {
      st.nextLookup = f + 30;
      veh = st.veh = findVehicle(model);
    }
    let changed = false;
    // spinners → blur
    let spinning = false;
    for (let i = 0; i < spinners.length; i++) {
      const s = spinners[i];
      if (!s.bone) continue;
      let target = 0;
      if (s.manual !== null) {
        if (dt > 0) s.bone.rotation[s.axis] = (s.bone.rotation[s.axis] + s.manual * dt) % TAU;
        target = smooth(4, 16, Math.abs(s.manual));
        s.last = s.bone.rotation[s.axis];
      } else {
        const a = s.bone.rotation[s.axis];
        const d = s.first ? 0 : Math.abs(wrapAngle(a - s.last));
        s.first = false;
        s.last = a;
        if (dt > 0) target = smooth(0.1, 0.42, d);
        else target = s.level;
      }
      if (model.burnt) target = 0;
      s.level += (target - s.level) * Math.min(1, dt * 8 + (target > s.level ? 0.25 : 0));
      if (s.level < 0.01) s.level = 0;
      if (s.level > 0.08) spinning = true;
      if (s.disc !== undefined && s.disc >= 0) uBlur[s.disc] = s.level * 0.9;
      model.blur[s.name] = s.level;
      if (s.blades && !s.blades.userData.wreckHide) {
        const hide = s.level > 0.55;
        const sc = hide ? 0.0001 : 1;
        if (s.blades.scale.x !== sc) s.blades.scale.setScalar(sc);
      }
    }
    if (blurMesh) blurMesh.visible = uBlur[0] + uBlur[1] + uBlur[2] + uBlur[3] > 0.01;
    // engine state: a driver aboard or something spinning
    const engine = !model.burnt && (spinning || !!(veh && veh.driver));
    if (engine !== st.engine) {
      st.engine = engine;
      changed = true;
    }
    // blink patterns
    if (sx.beacon) {
      const ph = (now * 0.85) % 1;
      const on = ph < 0.1 ? 1 : 0;
      if (on !== st.beaconOn) {
        st.beaconOn = on;
        changed = true;
      }
    }
    if (sx.strobe) {
      const ph = (now * 0.75) % 1;
      const on = ph < 0.035 || (ph > 0.1 && ph < 0.135) ? 1 : 0;
      if (on !== st.strobeOn) {
        st.strobeOn = on;
        changed = true;
      }
    }
    if (sx.hover) {
      const p = 0.82 + 0.18 * Math.sin(now * 7.3);
      if (Math.abs(p - st.pulse) > 0.04) {
        st.pulse = p;
        changed = true;
      }
    }
    if (ring && ring.bone && !model.burnt) ring.bone.rotation.y = (ring.bone.rotation.y + dt * ring.speed * (engine ? 1 : 0.25)) % TAU;
    // inputs: explicit setInputs, else the vehicle's controls when it exposes them
    let I = st.inputs;
    if (now - I.t > 0.5 && veh && veh.controls && typeof veh.controls.steer === 'number') I = veh.controls;
    const k = Math.min(1, dt * 10);
    for (let i = 0; i < steers.length; i++) {
      const s = steers[i];
      if (!s.bone) continue;
      const v = typeof I[s.input] === 'number' ? I[s.input] : 0;
      const cur = s.bone.rotation[s.axis] - s.base;
      s.bone.rotation[s.axis] = s.base + cur + (v * s.max - cur) * k;
    }
    if (now - st.surfManual > 0.5) {
      const tgt = st.surf;
      const roll = typeof I.roll === 'number' ? I.roll : 0;
      const pitch = typeof I.pitch === 'number' ? I.pitch : 0;
      const yaw = typeof I.yaw === 'number' ? I.yaw : 0;
      tgt.aileron += (roll - tgt.aileron) * k;
      tgt.elevator += (pitch - tgt.elevator) * k;
      tgt.rudder += (yaw - tgt.rudder) * k;
      applySurfaces();
    }
    // tracks from the vehicle's own motion (unless driven explicitly)
    if (sx.tracks && now - st.tracksManual > 0.5) {
      const e = group.matrixWorld.elements;
      _v.set(e[12], e[13], e[14]);
      _f.set(e[8], 0, e[10]);
      const yaw = Math.atan2(_f.x, _f.z);
      if (st.hasPos) {
        const dx = _v.x - st.lastPos.x;
        const dz = _v.z - st.lastPos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 8) {
          const fl = Math.hypot(_f.x, _f.z) || 1;
          const d = (dx * _f.x + dz * _f.z) / fl;
          const dy = wrapAngle(yaw - st.lastYaw);
          const half = sx.tracks.track / 2;
          tracks.left += d - dy * half;
          tracks.right += d + dy * half;
          if (Math.abs(d) > 1e-5 || Math.abs(dy) > 1e-6) applyTracks();
        }
      }
      st.lastPos.copy(_v);
      st.lastYaw = yaw;
      st.hasPos = true;
    }
    if (changed) model.setLights(EMPTY);
  }
  const anim = new THREE.Object3D();
  anim.name = 'sx:anim';
  anim.updateMatrix = function updateAnim() {
    THREE.Object3D.prototype.updateMatrix.call(this);
    try {
      tick();
    } catch (err) {
      // never break the render traversal
      if (!st.err) {
        st.err = true;
        console.warn('[MUGEN] vehicle animator', err);
      }
    }
  };
  group.add(anim);
  // run before the bones in the traversal so this frame's poses are used
  group.children.splice(group.children.indexOf(anim), 1);
  group.children.unshift(anim);

  // ---- damage / wreck ----
  const baseSetDamage = model.setDamage;
  model.setDamage = function setDamage(zone, amount) {
    baseSetDamage.call(model, zone, amount);
    const w = model.burnt;
    if (w === st.wrecked) return;
    st.wrecked = w;
    for (let i = 0; i < wreck.length; i++) {
      const r = wreck[i];
      if (!r.bone) continue;
      if (w) {
        if (r.hide) {
          r.bone.scale.setScalar(0.0001);
          r.bone.userData.wreckHide = true;
        }
        if (r.rot) r.bone.rotation.set(r.base.x + r.rot[0], r.base.y + r.rot[1], r.base.z + r.rot[2]);
      } else {
        r.bone.scale.setScalar(1);
        r.bone.userData.wreckHide = false;
        r.bone.rotation.copy(r.base);
      }
    }
    if (treadMesh) treadMesh.material.userData.uBurn.value = w ? 1 : 0;
    if (blurMesh && w) {
      uBlur.fill(0);
      blurMesh.visible = false;
    }
    model.setLights(EMPTY);
  };

  const baseDispose = model.dispose;
  model.dispose = function dispose() {
    if (st.disposed) return;
    st.disposed = true;
    baseDispose.call(model);
    for (const m of extras.meshes) if (m.parent) m.parent.remove(m);
    for (const m of extras.mats) m.dispose();
    if (extras.skel) extras.skel.dispose();
    if (anim.parent) anim.parent.remove(anim);
    st.veh = null;
  };

  model.info.drawCalls += (blurMesh ? 1 : 0) + (treadMesh ? 1 : 0);
  if (treadMesh) model.info.tris += sx.treadGeo.index.count / 3;
  setGear(1);
  model.setLights(EMPTY);
  return model;
}
