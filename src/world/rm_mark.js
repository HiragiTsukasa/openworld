// MUGEN CITY — road markings (Japanese conventions, left-hand traffic) as decals from the
// `road_markings` atlas (G.textures.frames): centre lines (white dashed / white solid / yellow),
// lane lines, edge lines, expressway lines (8 m / 12 m dashes) continued through ramp junctions,
// stop lines, 止まれ, ◇ crosswalk warnings, turn arrows on signalised multi-lane approaches,
// crosswalk zebras, speed numbers, parking bays, bus stop boxes, runway (centre line, edges,
// threshold bars, designators, aiming points) and taxiway lines.
//
// Every decal is draped onto the road surface exactly like the asphalt (same lattice), lifted a
// few millimetres and drawn with a stronger depth bias; the material fades them out towards
// the LOD 0 ring edge.

import { G } from '../core/game.js';
import { PART } from './rm_build.js';
import { pointAtStation } from './roadnet.js';

const LIFT = 0.006;
let F = null;
/** bus stops per segment id: [{x, z, side}] */
const busStops = new Map();
const _p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const _q = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

function frame(name) {
  return (F && F[name]) || null;
}

export function markInit() {
  try {
    F = G.textures.frames('road_markings');
  } catch (_) {
    F = null;
  }
  busStops.clear();
  const pois = (G.world && G.world.pois) || [];
  for (let i = 0; i < pois.length; i++) {
    const p = pois[i];
    if (p.type !== 'bus_stop' || !p.data || p.data.segment === undefined) continue;
    let list = busStops.get(p.data.segment);
    if (!list) busStops.set(p.data.segment, (list = []));
    list.push({ x: p.x, z: p.z, side: p.data.side || 1 });
  }
}

/**
 * decal(B, f, cx, cz, tx, tz, hl, hw, uA, uB, vA, vB) — rectangle centred at (cx, cz), half
 * length hl along the driving direction (tx, tz) (= +V of the frame), half width hw (u to the
 * right of the driver), mapped to the frame sub-rectangle [uA..uB] × [vA..vB] (0..1).
 */
function decal(B, f, cx, cz, tx, tz, hl, hw, uA = 0, uB = 1, vA = 0, vB = 1) {
  if (!f || hl <= 0.01 || hw <= 0.005) return;
  const rx = -tz;
  const rz = tx;
  const du = f.u1 - f.u0;
  const dv = f.v1 - f.v0;
  const uc = f.u0 + du * (uA + uB) * 0.5;
  const vc = f.v0 + dv * (vA + vB) * 0.5;
  B.uvAffine(cx, cz, tx, tz, uc, (du * (uB - uA)) / (2 * hw), vc, (dv * (vB - vA)) / (2 * hl));
  B.drapeQuad(
    PART.MARK,
    cx - tx * hl - rx * hw, cz - tz * hl - rz * hw,
    cx - tx * hl + rx * hw, cz - tz * hl + rz * hw,
    cx + tx * hl + rx * hw, cz + tz * hl + rz * hw,
    cx + tx * hl - rx * hw, cz + tz * hl - rz * hw,
    LIFT, false
  );
}

// ------------------------------------------------------------------------------------------------
// strip edges
// ------------------------------------------------------------------------------------------------

/** markings of strip edge k of a segment */
export function markEdge(B, seg, k) {
  if (!F || seg.type === 'dirt' || seg.type === 'alley') return;
  const strip = seg.strip;
  const p0 = strip[k];
  const p1 = strip[k + 1];
  const sA = p0.s;
  const sB = p1.s;
  const ds = sB - sA;
  if (ds < 0.05) return;
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
  const ex = (p1.x - p0.x) / len;
  const ez = (p1.z - p0.z) / len;
  B.deck = seg.bridge ? { ax: p0.x, az: p0.z, ex, ez, len, y0: p0.y, y1: p1.y } : null;
  B.part(PART.MARK).color(0.92, 0.92, 0.92);
  const solid = frame('line_solid');
  const yellow = frame('line_yellow');

  /** line piece between stations s0..s1 at lateral offset lat (mitred, continuous across edges) */
  const line = (s0, s1, lat, w, f) => {
    if (s0 < sA) s0 = sA;
    if (s1 > sB) s1 = sB;
    if (s1 - s0 < 0.05 || !f) return;
    const t0 = (s0 - sA) / ds;
    const t1 = (s1 - sA) / ds;
    const hw = w * 0.5;
    const ax = p0.x + p0.nx * (lat - hw);
    const az = p0.z + p0.nz * (lat - hw);
    const bx = p0.x + p0.nx * (lat + hw);
    const bz = p0.z + p0.nz * (lat + hw);
    const cx = p1.x + p1.nx * (lat + hw);
    const cz = p1.z + p1.nz * (lat + hw);
    const dx = p1.x + p1.nx * (lat - hw);
    const dz = p1.z + p1.nz * (lat - hw);
    const x0a = ax + (dx - ax) * t0;
    const z0a = az + (dz - az) * t0;
    const x0b = bx + (cx - bx) * t0;
    const z0b = bz + (cz - bz) * t0;
    const x1a = ax + (dx - ax) * t1;
    const z1a = az + (dz - az) * t1;
    const x1b = bx + (cx - bx) * t1;
    const z1b = bz + (cz - bz) * t1;
    const mx = (x0a + x0b + x1a + x1b) * 0.25;
    const mz = (z0a + z0b + z1a + z1b) * 0.25;
    const L = (s1 - s0) * 0.5;
    const du = f.u1 - f.u0;
    const dv = f.v1 - f.v0;
    B.uvAffine(mx, mz, ex, ez, f.u0 + du * 0.5, (du * 0.56) / w, f.v0 + dv * 0.5, (dv * 0.8) / Math.max(L * 2, 3));
    B.drapeQuad(PART.MARK, x0a, z0a, x0b, z0b, x1b, z1b, x1a, z1a, LIFT, false);
  };
  const solidLine = (lat, w, f) => {
    // ≤ 6 m pieces (the frame is stretched along)
    const n = Math.max(1, Math.ceil(ds / 6));
    for (let i = 0; i < n; i++) line(sA + (ds * i) / n, sA + (ds * (i + 1)) / n, lat, w, f || solid);
  };
  const dashed = (lat, w, dash, period, f) => {
    for (let j = Math.floor(sA / period); j * period < sB; j++) line(j * period, j * period + dash, lat, w, f || solid);
  };

  const lw = seg.laneWidth;
  const L = seg.lanes;
  const med = seg.median || 0;
  const half = seg.half;
  if (seg.type === 'runway') {
    runwayEdge(seg, sA, sB, line);
    return;
  }
  if (seg.type === 'taxiway') {
    solidLine(0, 0.3, yellow);
    solidLine(half - 1.6, 0.25, yellow);
    solidLine(-(half - 1.6), 0.25, yellow);
    return;
  }
  const express = seg.type === 'expressway';
  if (seg.oneWay) {
    const edge = (L * lw) / 2;
    for (let l = 1; l < L; l++) dashed((l - L / 2) * lw, 0.15, express ? 8 : 5, express ? 20 : 10);
    if (seg.shoulder > 0.3 || express) {
      solidLine(edge + 0.1, express ? 0.2 : 0.15);
      solidLine(-edge - 0.1, express ? 0.2 : 0.15);
    }
  } else if (med > 0) {
    // divided: expressway (barrier in the median) or arterial (raised median)
    const ln = express ? 0.2 : 0.15;
    for (let side = -1; side <= 1; side += 2) {
      if (express) solidLine((med * 0.5 + 0.15) * side, ln);
      for (let l = 1; l < L; l++) dashed((med * 0.5 + l * lw) * side, 0.15, express ? 8 : 5, express ? 20 : 10);
      if (express || seg.shoulder > 0.3) solidLine((med * 0.5 + L * lw + 0.1) * side, ln);
    }
  } else if (seg.type === 'rural') {
    // centre: yellow on mountain roads, white solid on bends, white dashed on straights
    const bend = Math.abs(p0.tx * p1.tz - p0.tz * p1.tx) > 0.035;
    if (seg.cls === 'mountain') solidLine(0, 0.15, yellow);
    else if (bend) solidLine(0, 0.15);
    else dashed(0, 0.15, 5, 10);
    if (seg.shoulder > 0.3) {
      solidLine(L * lw + 0.08, 0.15);
      solidLine(-(L * lw + 0.08), 0.15);
    }
  } else if (L >= 2) {
    solidLine(0, 0.15, yellow);
    for (let l = 1; l < L; l++) {
      dashed(l * lw, 0.15, 5, 10);
      dashed(-l * lw, 0.15, 5, 10);
    }
  } else if (seg.cls !== 'narrow' && lw >= 3) {
    dashed(0, 0.15, 5, 10);
  } else if (seg.sidewalk) {
    // narrow streets: no centre line, side lines near the kerbs
    solidLine(half - 0.55, 0.15);
    solidLine(-(half - 0.55), 0.15);
  }

  // roadside parking: lane boundary + bay ticks
  if (seg.parking) {
    const edge = med * 0.5 + L * lw;
    solidLine(edge, 0.12);
    solidLine(-edge, 0.12);
    const start = seg.strip[0].s + 8;
    const end = seg.strip[seg.strip.length - 1].s - 8;
    const BAY = 6.2;
    for (let j = Math.max(0, Math.ceil((sA - start) / BAY)); start + j * BAY < sB && start + j * BAY <= end + 0.01; j++) {
      const s = start + j * BAY;
      if (s < sA) continue;
      const t = (s - sA) / ds;
      for (let side = -1; side <= 1; side += 2) {
        const lat = ((edge + half) * 0.5) * side;
        const x = p0.x + p0.nx * lat + (p1.x + p1.nx * lat - p0.x - p0.nx * lat) * t;
        const z = p0.z + p0.nz * lat + (p1.z + p1.nz * lat - p0.z - p0.nz * lat) * t;
        // tick across the bay: frame stretched across (driving direction = across the road)
        decal(B, solid, x, z, -ez * side, ex * side, (half - edge) * 0.5 - 0.1, 0.06, 0.22, 0.78, 0.1, 0.9);
      }
    }
  }

  // speed numbers in each direction every ~280 m (arterials / rural)
  if ((seg.type === 'arterial' || seg.type === 'rural') && !seg.bridge) {
    const kmh = Math.round((seg.speedLimit * 3.6) / 10) * 10;
    const f = frame('speed_' + Math.min(60, Math.max(30, kmh)));
    const segS0 = seg.strip[0].s;
    const segS1 = seg.strip[seg.strip.length - 1].s;
    for (let s = Math.ceil((sA - 60) / 280) * 280 + 60; s < sB; s += 280) {
      if (s < sA || s < segS0 + 35 || s > segS1 - 35) continue;
      const t = (s - sA) / ds;
      for (let dir = -1; dir <= 1; dir += 2) {
        // driving direction dir·e; lane centre on the left of it (left-hand traffic)
        const lat = -(med * 0.5 + lw * 0.5) * dir;
        const x = p0.x + p0.nx * lat + (p1.x + p1.nx * lat - p0.x - p0.nx * lat) * t;
        const z = p0.z + p0.nz * lat + (p1.z + p1.nz * lat - p0.z - p0.nz * lat) * t;
        decal(B, f, x, z, ex * dir, ez * dir, 2, Math.min(0.8, lw * 0.25));
      }
    }
  }

  // bus stop boxes in the kerb lane
  const stops = busStops.get(seg.id);
  if (stops) {
    const f = frame('bus_stop');
    for (let i = 0; i < stops.length; i++) {
      const st = stops[i];
      const proj = ((st.x - p0.x) * ex + (st.z - p0.z) * ez) / len;
      if (proj < 0 || proj >= 1) continue;
      const lat = (med * 0.5 + (L - 0.5) * lw) * st.side;
      const x = p0.x + p0.nx * lat + (p1.x + p1.nx * lat - p0.x - p0.nx * lat) * proj;
      const z = p0.z + p0.nz * lat + (p1.z + p1.nz * lat - p0.z - p0.nz * lat) * proj;
      // drivers in that kerb lane travel along −side·(right normal) ... i.e. a→b when side < 0
      const dir = st.side > 0 ? -1 : 1;
      decal(B, f, x, z, ex * dir, ez * dir, 3.2, Math.min(1.5, lw * 0.45));
    }
  }
}

// ------------------------------------------------------------------------------------------------
// runway
// ------------------------------------------------------------------------------------------------

/** 7-segment strokes per digit: [a b c d e f g] */
const SEG7 = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011'];

function runwayFeatures(seg) {
  if (seg._rwy) return seg._rwy;
  const out = [];
  const L0 = seg.strip[0].s;
  const L1 = seg.strip[seg.strip.length - 1].s;
  const paved = Math.max(10, seg.half - (seg.shoulder || 2.5));
  // rect in station space [s0, s1] × [l0, l1]
  const rect = (s0, s1, l0, l1) => out.push({ s0, s1, lat: (l0 + l1) * 0.5, w: Math.abs(l1 - l0) });
  // edges and centre line
  rect(L0, L1, paved - 0.9, paved);
  rect(L0, L1, -paved, -paved + 0.9);
  // overall direction a → b (+s) and its designator
  const a = seg.points[0];
  const b = seg.points[seg.points.length - 1];
  const bearing = ((Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI + 360) % 360;
  let desA = Math.round(bearing / 10) % 36;
  if (desA === 0) desA = 36;
  let desB = (desA + 18) % 36;
  if (desB === 0) desB = 36;
  for (let end = 0; end < 2; end++) {
    // landing frame: forward f (station increases from the threshold), right = +lat for end 0
    const sign = end === 0 ? 1 : -1;
    const base = end === 0 ? L0 : L1;
    const S = (d) => base + d * sign;
    const R = (l) => l * sign;
    const fr = (d0, d1, l0, l1) => {
      const sa = S(d0);
      const sb = S(d1);
      const la = R(l0);
      const lb = R(l1);
      rect(Math.min(sa, sb), Math.max(sa, sb), Math.min(la, lb), Math.max(la, lb));
    };
    // threshold bars ("piano keys"): 6 each side
    for (let q = 0; q < 6; q++) {
      const l = 3 + q * 2.9;
      fr(6, 36, l, l + 1.8);
      fr(6, 36, -l - 1.8, -l);
    }
    // designator: two digits, 9 m tall, from 48 m
    const des = end === 0 ? desA : desB;
    const txt = (des < 10 ? '0' : '') + des;
    for (let c = 0; c < 2; c++) {
      const bits = SEG7[+txt[c]];
      const left = c === 0 ? -6.2 : 1.2;
      const W = 5;
      const H = 11;
      const t = 1.1;
      const d0 = 48;
      // pilot's view: up = forward; a = top
      if (bits[0] === '1') fr(d0 + H - t, d0 + H, left, left + W);
      if (bits[1] === '1') fr(d0 + H / 2, d0 + H, left + W - t, left + W);
      if (bits[2] === '1') fr(d0, d0 + H / 2, left + W - t, left + W);
      if (bits[3] === '1') fr(d0, d0 + t, left, left + W);
      if (bits[4] === '1') fr(d0, d0 + H / 2, left, left + t);
      if (bits[5] === '1') fr(d0 + H / 2, d0 + H, left, left + t);
      if (bits[6] === '1') fr(d0 + H / 2 - t / 2, d0 + H / 2 + t / 2, left, left + W);
    }
    // aiming point blocks and touchdown zone bars
    fr(300, 345, 6, 15);
    fr(300, 345, -15, -6);
    for (let q = 0; q < 3; q++) {
      const d = 150 + q * 150;
      if (d === 300) continue;
      fr(d, d + 22, 4, 5.8);
      fr(d, d + 22, 7, 8.8);
      fr(d, d + 22, -5.8, -4);
      fr(d, d + 22, -8.8, -7);
    }
  }
  // centre line dashes between the designators
  for (let s = L0 + 80; s + 30 < L1 - 70; s += 50) rect(s, s + 30, -0.45, 0.45);
  seg._rwy = out;
  return out;
}

function runwayEdge(seg, sA, sB, line) {
  const feats = runwayFeatures(seg);
  const solid = frame('line_solid');
  for (let i = 0; i < feats.length; i++) {
    const f = feats[i];
    if (f.s1 <= sA || f.s0 >= sB) continue;
    // long features in ≤ 8 m pieces
    const a = Math.max(sA, f.s0);
    const b = Math.min(sB, f.s1);
    const n = Math.max(1, Math.ceil((b - a) / 8));
    for (let q = 0; q < n; q++) line(a + ((b - a) * q) / n, a + ((b - a) * (q + 1)) / n, f.lat, f.w, solid);
  }
}

// ------------------------------------------------------------------------------------------------
// junction markings
// ------------------------------------------------------------------------------------------------

/** position at distance d beyond the strip end of arm A (outwards), with the outward tangent */
function armPoint(A, d, out) {
  const seg = A.segment;
  const s = A.atA ? seg.cutA + d : seg.length - seg.cutB - d;
  pointAtStation(seg, s, out);
  if (!A.atA) {
    out.dx = -out.dx;
    out.dz = -out.dz;
  }
  return out;
}

const TURN_FRAME = { s: 'arrow_straight', l: 'arrow_left', r: 'arrow_right', sl: 'arrow_straight_left', sr: 'arrow_straight_right' };

/** zebras, stop lines, 止まれ, ◇, turn arrows, expressway lines through ramp junctions */
export function markNode(B, n) {
  if (!F) return;
  const arms = n.arms;
  const m = arms.length;
  let deck = false;
  for (let k = 0; k < n.segments.length; k++) if (n.segments[k].bridge) deck = true;
  B.deck = deck ? { flat: n.y } : null;
  B.part(PART.MARK).color(0.92, 0.92, 0.92);
  const solid = frame('line_solid');
  // zebra crossings: stripes along the road, 0.45 m wide every 0.9 m
  for (let k = 0; k < n.crosswalks.length; k++) {
    const cw = n.crosswalks[k];
    const ax = (cw.x1 - cw.x0) / cw.length;
    const az = (cw.z1 - cw.z0) / cw.length;
    const count = Math.max(1, Math.floor((cw.length - 0.5) / 0.9));
    const start = (cw.length - (count - 1) * 0.9) * 0.5;
    for (let s = 0; s < count; s++) {
      const d = start + s * 0.9;
      decal(B, solid, cw.x0 + ax * d, cw.z0 + az * d, cw.dx, cw.dz, cw.width * 0.5, 0.225, 0.22, 0.78, 0.05, 0.95);
    }
  }
  if (m >= 3) {
    const stopF = frame('stop_line');
    for (let k = 0; k < m; k++) {
      const A = arms[k];
      const seg = A.segment;
      if (seg.type === 'dirt' || seg.type === 'runway' || seg.type === 'taxiway') continue;
      if (seg.gradeSep && !seg.ramp) continue;
      if (seg.oneWay && (A.atA ? seg.lanesBack.length === 0 : seg.lanesFwd.length === 0)) continue;
      if (A.rule === 'priority' || A.rule === 'none') continue;
      const lw = seg.laneWidth;
      const L = seg.lanes;
      const lat0 = seg.oneWay ? -(L * lw) / 2 : (seg.median || 0) * 0.5;
      const w = L * lw;
      const room = seg.length - seg.cutA - seg.cutB;
      // stop line 1.2 m beyond the strip end, across the incoming lanes
      if (room > 4) {
        armPoint(A, 1.2, _p);
        const rx = -_p.dz;
        const rz = _p.dx;
        const lc = lat0 + w * 0.5;
        // incoming traffic drives towards the node: forward = −outward
        decal(B, stopF, _p.x + rx * lc, _p.z + rz * lc, -_p.dx, -_p.dz, 0.225, w * 0.5 - 0.1, 0, 1, 0.1, 0.9);
      }
      // 止まれ on single-lane stop approaches
      if (A.rule === 'stop' && L === 1 && room > 14 && seg.type !== 'alley') {
        armPoint(A, 5.2, _p);
        const rx = -_p.dz;
        const rz = _p.dx;
        const lc = lat0 + lw * 0.5;
        decal(B, frame('stop_text'), _p.x + rx * lc, _p.z + rz * lc, -_p.dx, -_p.dz, 2.5, Math.min(1.5, lw * 0.5 - 0.2));
      }
      // ◇ 30 m before crosswalks
      const hasCw = n.crosswalks.some((c) => c.arm === k);
      if (hasCw && room > 46 && seg.type !== 'alley') {
        armPoint(A, 31, _p);
        const rx = -_p.dz;
        const rz = _p.dx;
        for (let l = 0; l < L; l++) {
          const lc = lat0 + (l + 0.5) * lw;
          decal(B, frame('diamond'), _p.x + rx * lc, _p.z + rz * lc, -_p.dx, -_p.dz, 2.5, 0.75);
        }
      }
      // turn arrows on signalised approaches with ≥ 2 incoming lanes
      if (A.rule === 'signal' && L >= 2 && room > 30) {
        const lanes = A.atA ? seg.lanesBack : seg.lanesFwd;
        armPoint(A, 9, _p);
        armPoint(A, 26, _q);
        for (let l = 0; l < lanes.length; l++) {
          const lane = lanes[l];
          let s = false;
          let lt = false;
          let rt = false;
          for (let q = 0; q < lane.turns.length; q++) {
            const t = lane.turns[q];
            if (t === 'straight') s = true;
            else if (t === 'left') lt = true;
            else if (t === 'right') rt = true;
          }
          const key = s ? (lt && !rt ? 'sl' : rt && !lt ? 'sr' : 's') : lt ? 'l' : rt ? 'r' : null;
          if (!key) continue;
          const f = frame(TURN_FRAME[key]);
          const lc = lat0 + (lane.index + 0.5) * lw;
          const hw = key === 's' ? 0.6 : key.length === 2 ? 1 : 0.8;
          for (const P of [_p, _q]) {
            const rx = -P.dz;
            const rz = P.dx;
            decal(B, f, P.x + rx * lc, P.z + rz * lc, -P.dx, -P.dz, 2.5, Math.min(hw, lw * 0.45));
          }
        }
      }
    }
  }
  // expressway lines continued through ramp junctions (main pair of arms)
  if (m === 3 && n.mainSegment && n.mainSegment.gradeSep && !n.mainSegment.ramp) {
    let A = null;
    let Bm = null;
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const a = arms[i];
        const b = arms[j];
        if (a.segment.ramp || b.segment.ramp || a.segment.type !== 'expressway' || b.segment.type !== 'expressway') continue;
        if (a.dx * b.dx + a.dz * b.dz < -0.85) {
          A = a;
          Bm = b;
        }
      }
    }
    if (A && Bm && A.cut > 0.5 && Bm.cut > 0.5) {
      const seg = A.segment;
      const lw = seg.laneWidth;
      const med = seg.median || 0;
      for (let side = -1; side <= 1; side += 2) {
        const lats = [];
        if (med > 0) lats.push([(med * 0.5 + 0.15) * side, 0]);
        for (let l = 1; l < seg.lanes; l++) lats.push([(med * 0.5 + l * lw) * side, 1]);
        for (const [lat, dash] of lats) {
          const ax = A.sx + A.rx * lat;
          const az = A.sz + A.rz * lat;
          const bx = Bm.sx - Bm.rx * lat;
          const bz = Bm.sz - Bm.rz * lat;
          const l = Math.hypot(bx - ax, bz - az);
          if (l < 1 || l > 80) continue;
          const tx = (bx - ax) / l;
          const tz = (bz - az) / l;
          if (dash) {
            for (let s = 0; s + 2 < l; s += 20) {
              const e = Math.min(l, s + 8);
              decal(B, solid, ax + tx * (s + e) * 0.5, az + tz * (s + e) * 0.5, tx, tz, (e - s) * 0.5, 0.075, 0.22, 0.78, 0.1, 0.9);
            }
          } else {
            decal(B, solid, (ax + bx) * 0.5, (az + bz) * 0.5, tx, tz, l * 0.5, 0.1, 0.22, 0.78, 0.1, 0.9);
          }
        }
      }
    }
  }
  B.deck = null;
}
