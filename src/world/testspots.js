// MUGEN CITY — position finders on the real island for tests, tools and debug (no system).
//
// Registered by roads.js as G.debug helpers (see docs/api/world.md "Finding test positions"):
//
//   G.debug.findDriveSpot(x, z, opts?)  → {x, y, z, yaw, lane, s, length, type} | null
//       a lane point near (x, z) with a straight, gentle, kerb-free stretch of `length` m ahead
//       whose corridor (`left` / `right` m beyond the lane centre) is verified free of static /
//       prop / vehicle colliders with physics overlap tests (chunks are loaded around it).
//   G.debug.findOpenGround(x, z, opts?) → {x, y, z} | null
//       flat ground (no road, no lot, no water) of `radius` m free of colliders.
//   G.debug.findSeaSpot(x, z, opts?)    → {x, z, depth, minDepth} | null
//       nearest sea point whose whole disc of `radius` m is at least `minDepth` deep.
//   G.debug.findShore(x, z, opts?)      → {x, y, z, seaX, seaZ, yaw} | null
//       a dry beach point near (x, z) with open sea in direction `yaw` (seaX / seaZ ≈ 400 m out).
//   G.debug.findClearSpot(x, z, opts?)  → {x, y, z} | null
//       nearest dry point (roads and lots allowed) with `radius` m free of colliders — where a
//       vehicle or prop can be dropped next to the player.
//
// All are deterministic for a given world (no RNG), allocation-light and never throw.

import { G } from '../core/game.js';

const _p = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
const _q = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };

function groupsMask() {
  const GR = G.physics && G.physics.GROUPS;
  if (!GR) return undefined;
  return (GR.STATIC | 0) | (GR.PROP | 0) | (GR.VEHICLE | 0);
}

/** true when a sphere at (x, y, z) touches a static / prop / vehicle collider */
function blocked(x, y, z, r, groups) {
  let hit = false;
  try {
    G.physics.overlapSphere({ x, y, z }, r, () => {
      hit = true;
    }, { groups });
  } catch (err) {
    return false;
  }
  return hit;
}

function loadAround(x, z) {
  if (!G.chunks) return;
  if (!(G.chunks.isReady && G.chunks.isReady(x, z))) G.chunks.ensureLoadedAround(x, z);
}

/**
 * findDriveSpot(x, z, opts) — opts: {length = 80, left = 1.2, right = 1.2, maxR = 2500,
 * types = ['street', 'arterial', 'rural'], maxGrade = 0.05, maxTurn = 0.05, traffic = true,
 * tries = 30}. `left` / `right` are measured from the lane centre to the driver's left / right.
 */
export function findDriveSpot(x, z, opts) {
  const o = opts || {};
  const R = G.roads;
  const W = G.world;
  if (!R || !R.lanes || !W) return null;
  const length = o.length || 80;
  const left = o.left !== undefined ? o.left : 1.2;
  const right = o.right !== undefined ? o.right : 1.2;
  const maxR = o.maxR || 2500;
  const types = o.types || ['street', 'arterial', 'rural'];
  const maxGrade = o.maxGrade || 0.05;
  const maxTurn = o.maxTurn || 0.05;
  const tries = o.tries || 30;
  const cands = [];
  for (const lane of R.lanes) {
    if (!lane || lane.length < length + 12) continue;
    if (o.traffic !== false && lane.traffic === false) continue;
    if (types.indexOf(lane.type) < 0) continue;
    const seg = lane.segment;
    if (seg && (seg.bridge || seg.ramp)) continue;
    for (let s = 6; s + length + 6 <= lane.length; s += 15) {
      R.lanePoint(lane, s, _p);
      const d = Math.hypot(_p.x - x, _p.z - z);
      if (d > maxR) continue;
      // straight and gentle: compare headings / heights along the stretch
      let ok = true;
      const y0 = _p.y;
      const hx = _p.dx;
      const hz = _p.dz;
      for (let t = length / 4; t <= length + 0.01 && ok; t += length / 4) {
        R.lanePoint(lane, s + t, _q);
        const turn = Math.abs(Math.atan2(hx * _q.dz - hz * _q.dx, hx * _q.dx + hz * _q.dz));
        if (turn > maxTurn || Math.abs(_q.y - y0) > maxGrade * t + 0.3) ok = false;
      }
      if (ok) cands.push({ lane, s, d });
    }
  }
  cands.sort((a, b) => a.d - b.d);
  const groups = groupsMask();
  let n = 0;
  for (const c of cands) {
    if (n++ >= tries) break;
    R.lanePoint(c.lane, c.s, _p);
    // corridor free of kerbs / medians / sidewalks (vehicle tests want a flat carriageway)
    let ok = true;
    for (let t = 0; t <= length && ok; t += 4) {
      R.lanePoint(c.lane, c.s + t, _q);
      const lx = _q.dz; // driver's left = (dz, -dx)
      const lz = -_q.dx;
      for (let u = -right; u <= left + 0.01; u += Math.max(0.8, (left + right) / 6)) {
        const px = _q.x + lx * u;
        const pz = _q.z + lz * u;
        if (W.surfaceAt && W.surfaceAt(px, pz) === 'sidewalk') {
          ok = false;
          break;
        }
        if (Math.abs(W.groundAt(px, pz, _q.y) - _q.y) > 0.1) {
          ok = false;
          break;
        }
      }
    }
    if (!ok) continue;
    // physics: load the stretch and sweep the corridor for colliders
    R.lanePoint(c.lane, c.s + length * 0.5, _q);
    loadAround(_q.x, _q.z);
    for (let t = 0; t <= length && ok; t += 2) {
      R.lanePoint(c.lane, c.s + t, _q);
      const lx = _q.dz;
      const lz = -_q.dx;
      for (let u = -right; u <= left + 0.01; u += Math.max(0.8, (left + right) / 6)) {
        // two heights: knocked-over poles / debris lie flat on the road (below a bonnet-height sphere)
        if (blocked(_q.x + lx * u, _q.y + 1.3, _q.z + lz * u, 0.8, groups) || blocked(_q.x + lx * u, _q.y + 0.45, _q.z + lz * u, 0.42, groups)) {
          ok = false;
          break;
        }
      }
    }
    if (!ok) continue;
    R.lanePoint(c.lane, c.s, _p);
    // loose / knocked-over props on the carriageway (thin poles lying flat slip between the
    // sweep spheres; a car spawned onto one drags it along)
    if (G.props && typeof G.props.inspect === 'function') {
      const hx = _p.dx;
      const hz = _p.dz;
      const lat = Math.max(left, right) + 0.6;
      let list = null;
      try {
        list = G.props.inspect({ x: _p.x + hx * length * 0.5, y: _p.y, z: _p.z + hz * length * 0.5 }, length * 0.5 + 4);
      } catch (_) {
        list = null;
      }
      for (let i = 0; list && i < list.length; i++) {
        const r = list[i];
        if (r.state !== 1 && !r.moved) continue;
        const dx = r.x - _p.x;
        const dz = r.z - _p.z;
        const along = dx * hx + dz * hz;
        const side = Math.abs(dx * hz - dz * hx);
        if (along > -2 && along < length + 2 && side < lat) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }
    return { x: _p.x, y: _p.y, z: _p.z, yaw: Math.atan2(_p.dx, _p.dz), lane: c.lane.id, s: c.s, length, type: c.lane.type };
  }
  return null;
}

/**
 * findOpenGround(x, z, opts) — opts: {radius = 10, maxSlope = 0.12, maxR = 1500, step = 24,
 * minY = 1}. Flat dry ground off roads and lots, free of colliders within `radius`.
 */
export function findOpenGround(x, z, opts) {
  const o = opts || {};
  const W = G.world;
  if (!W) return null;
  const radius = o.radius || 10;
  const maxSlope = o.maxSlope || 0.12;
  const maxR = o.maxR || 1500;
  const step = o.step || 24;
  const minY = o.minY !== undefined ? o.minY : 1;
  const R = G.roads;
  const groups = groupsMask();
  const cands = [];
  for (let r = 0; r <= maxR; r += step) {
    const n = r === 0 ? 1 : Math.max(6, Math.round((2 * Math.PI * r) / step));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (!W.inBounds(px, pz)) continue;
      const h = W.approxHeightAt ? W.approxHeightAt(px, pz) : W.heightAt(px, pz);
      if (h < minY || W.isWater(px, pz)) continue;
      let ok = true;
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = 0; k < 9 && ok; k++) {
        const qx = px + ((k % 3) - 1) * radius;
        const qz = pz + (Math.floor(k / 3) - 1) * radius;
        if ((R && R.isOnRoad && R.isOnRoad(qx, qz)) || (W.lotAt && W.lotAt(qx, qz))) ok = false;
        const hh = W.approxHeightAt ? W.approxHeightAt(qx, qz) : W.heightAt(qx, qz);
        if (hh < lo) lo = hh;
        if (hh > hi) hi = hh;
      }
      if (!ok || hi - lo > maxSlope * radius * 2) continue;
      cands.push({ x: px, z: pz });
      if (cands.length >= 12) break;
    }
    if (cands.length >= 12) break;
  }
  for (const c of cands) {
    loadAround(c.x, c.z);
    let lo = Infinity;
    let hi = -Infinity;
    let ok = true;
    for (let k = 0; k < 25 && ok; k++) {
      const qx = c.x + ((k % 5) - 2) * radius * 0.5;
      const qz = c.z + (Math.floor(k / 5) - 2) * radius * 0.5;
      const hh = W.groundAt(qx, qz);
      if (hh < lo) lo = hh;
      if (hh > hi) hi = hh;
      if (blocked(qx, hh + 1.2, qz, Math.max(1, radius * 0.3), groups)) ok = false;
    }
    if (!ok || hi - lo > maxSlope * radius * 2) continue;
    return { x: c.x, y: W.groundAt(c.x, c.z), z: c.z };
  }
  return null;
}

/**
 * findSeaSpot(x, z, opts) — opts: {minDepth = 12, radius = 120, maxR = 6000, step = 60}. Sea
 * (not inland water) point nearest (x, z) whose disc of `radius` m is at least `minDepth` deep.
 */
export function findSeaSpot(x, z, opts) {
  const o = opts || {};
  const W = G.world;
  if (!W) return null;
  const minDepth = o.minDepth || 12;
  const radius = o.radius !== undefined ? o.radius : 120;
  const maxR = o.maxR || 6000;
  const step = o.step || 60;
  const hAt = (px, pz) => (W.approxHeightAt ? W.approxHeightAt(px, pz) : W.heightAt(px, pz));
  for (let r = 0; r <= maxR; r += step) {
    const n = r === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * r) / step));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (!W.inBounds(px, pz) || Math.abs(px) > 7800 || Math.abs(pz) > 7800) continue;
      if (-hAt(px, pz) < minDepth) continue;
      let minD = Infinity;
      for (let k = 0; k < 17 && minD >= minDepth; k++) {
        const rr = k === 0 ? 0 : k <= 8 ? radius * 0.5 : radius;
        const aa = (k % 8) * (Math.PI / 4) + (k > 8 ? Math.PI / 8 : 0);
        const qx = px + Math.cos(aa) * rr;
        const qz = pz + Math.sin(aa) * rr;
        const d = -hAt(qx, qz);
        if (W.waterLevelAt(qx, qz) !== 0) minD = -1;
        else if (d < minD) minD = d;
      }
      if (minD < minDepth) continue;
      // exact heights at the centre (the coarse path may differ by a metre)
      const depth = -W.heightAt(px, pz);
      if (depth < minDepth) continue;
      return { x: px, z: pz, depth, minDepth: minD };
    }
  }
  return null;
}

/**
 * findShore(x, z, opts) — opts: {maxR = 3000, step = 40}. Dry land 3–40 m from the shoreline
 * nearest (x, z), looking out to open sea: {x, y, z, yaw (towards the sea), seaX, seaZ}.
 */
export function findShore(x, z, opts) {
  const o = opts || {};
  const W = G.world;
  if (!W || !W.coastDistance) return null;
  const maxR = o.maxR || 3000;
  const step = o.step || 40;
  const hAt = (px, pz) => (W.approxHeightAt ? W.approxHeightAt(px, pz) : W.heightAt(px, pz));
  for (let r = 0; r <= maxR; r += step) {
    const n = r === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * r) / step));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      const c = W.coastDistance(px, pz);
      if (c < 3 || c > 40) continue;
      const h = hAt(px, pz);
      if (h < 0.6 || h > 6 || W.isWater(px, pz)) continue;
      // seaward direction: down the coast-distance gradient
      const e = 8;
      let gx = W.coastDistance(px - e, pz) - W.coastDistance(px + e, pz);
      let gz = W.coastDistance(px, pz - e) - W.coastDistance(px, pz + e);
      const gl = Math.hypot(gx, gz);
      if (gl < 1e-3) continue;
      gx /= gl;
      gz /= gl;
      // open sea ahead: deep water 150..600 m out, no land in between
      let open = true;
      for (let t = 60; t <= 600 && open; t += 30) {
        const qx = px + gx * t;
        const qz = pz + gz * t;
        const hh = hAt(qx, qz);
        if (hh > -0.5 || (t >= 150 && hh > -4)) open = false;
      }
      if (!open) continue;
      return { x: px, y: W.groundAt(px, pz), z: pz, yaw: Math.atan2(gx, gz), seaX: px + gx * 400, seaZ: pz + gz * 400 };
    }
  }
  return null;
}

/**
 * findClearSpot(x, z, opts) — opts: {radius = 2.5, maxR = 60, step = 3, maxSlope = 0.25}.
 * Nearest dry point (ring search) whose disc of `radius` m is gentle and free of static / prop /
 * vehicle colliders (sphere tests at 0.6 m and 1.6 m above the ground).
 */
export function findClearSpot(x, z, opts) {
  const o = opts || {};
  const W = G.world;
  if (!W) return null;
  const radius = o.radius || 2.5;
  const maxR = o.maxR || 60;
  const step = o.step || 3;
  const maxSlope = o.maxSlope || 0.25;
  const groups = groupsMask();
  loadAround(x, z);
  for (let r = 0; r <= maxR; r += step) {
    const n = r === 0 ? 1 : Math.max(6, Math.round((2 * Math.PI * r) / step));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (!W.inBounds(px, pz) || W.isWater(px, pz)) continue;
      const y = W.groundAt(px, pz);
      let lo = y;
      let hi = y;
      for (let k = 0; k < 4; k++) {
        const hh = W.groundAt(px + (k === 0 ? radius : k === 1 ? -radius : 0), pz + (k === 2 ? radius : k === 3 ? -radius : 0));
        if (hh < lo) lo = hh;
        if (hh > hi) hi = hh;
      }
      if (hi - lo > maxSlope * radius * 2) continue;
      if (blocked(px, y + 0.6 + radius * 0.5, pz, radius, groups) || blocked(px, y + 1.6 + radius * 0.5, pz, radius, groups)) continue;
      return { x: px, y, z: pz };
    }
  }
  return null;
}

/** registers the helpers on G.debug (called by roads.js start) */
export function registerTestSpots() {
  const D = G.debug;
  if (!D || typeof D.register !== 'function') return;
  const wrap = (fn) => (x, z, opts) => {
    try {
      return fn(Number(x) || 0, Number(z) || 0, opts);
    } catch (err) {
      if (G.debug.log) G.debug.log('world', 'test spot helper failed', err);
      return null;
    }
  };
  D.register('findDriveSpot', wrap(findDriveSpot));
  D.register('findOpenGround', wrap(findOpenGround));
  D.register('findSeaSpot', wrap(findSeaSpot));
  D.register('findShore', wrap(findShore));
  D.register('findClearSpot', wrap(findClearSpot));
}
