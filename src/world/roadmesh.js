// MUGEN CITY — road chunk provider (G.roadmesh): carriageways, junctions with rounded kerbs,
// raised sidewalks with kerb stones, markings, shoulders / verges, guard rails, median
// barriers, noise walls, bridges (decks, parapets, piers, the two great bridges) and their
// colliders.
//
// Everything that lies on the ground is clipped into the terrain lattice of the chunk's LOD
// (rm_geo.clipConvex) and lifted with the lattice triangle's plane, so the asphalt is exactly
// the rendered terrain surface and the terrain collider (zero gap, zero float; the road
// materials win the depth test with a polygon offset). The vertices carry the terrain's
// geomorph delta, so roads follow the terrain while it morphs towards the next LOD near the
// ring edge. Bridge decks use the strip heights (their own trimesh colliders).
//
//   LOD 0  textured parts: asphalt / worn asphalt / concrete / gravel / sidewalk / kerb /
//          markings (atlas decals) / structures (concrete) / metal (rails, cables)
//   LOD 1  vertex-coloured carriageways + sidewalks on the 16 m lattice, simplified bridges
//   LOD 2  vertex-coloured carriageways on the 64 m far lattice (no alleys / dirt), bridges
//
// Every part of every chunk goes into one VarBatch (BatchedMesh) per material: ≈ 10 draw calls
// for all roads of the world, whatever the number of chunks.
//
// Physics: the roadway is the terrain heightfield itself (identical surface). Sidewalks, kerbs,
// raised medians, barriers, guard rails, noise walls and bridge decks / parapets form one static
// trimesh per chunk inside the physics radius.
//
// Ownership: each strip edge belongs to the chunk containing its midpoint, each node to the chunk
// containing it.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { VarBatch } from './rm_batch.js';
import { Builder, PART, PART_COUNT, TILE } from './rm_build.js';
import { markEdge, markNode, markInit } from './rm_mark.js';
import { bridgeEdge, bridgeNode, bridgeInit } from './rm_bridge.js';
import { edgeFurniture } from './rm_edge.js';
import { triangulate } from './rm_geo.js';
import { buildRoadSdf, sdfSegment, sdfNode } from './rm_sdf.js';
import { tileJob } from './heightfield.js';
import { KERB_RAMP } from './roadnet.js';

const CHUNK = CONFIG.CHUNK;
const HALF = CONFIG.WORLD_HALF;
/** width of the kerb stone strip on top of a sidewalk */
const KERB_W = 0.2;
/** time slice per resume of a chunk build (ms) */
const SLICE_MS = 0.9;

/** @type {Map<number, {edges: any[], nodes: any[]}>} */
const pieces = new Map();
/** far colours per part (linear rgb) */
const FAR_COL = [];
let batches = [];
let root = null;
/** the road field texture(s): [RG] or [carriageway R, sidewalk R] */
let sdfTex = [];
const stats = { builds: [0, 0, 0], maxMs: 0, lastMs: 0, sliceMax: 0, colliders: 0, colliderMs: 0, itemMax: 0, itemWhat: '', addMs: 0, geoMs: 0, sdfMs: 0, sdfSize: 0, sdfWalkSize: 0, sdfMinHalf: 0, sdfLayout: '', slices: 0, slicesLong: 0 };

function chunkKeyOf(x, z) {
  return Math.floor((x + HALF) / CHUNK) * 64 + Math.floor((z + HALF) / CHUNK);
}

function bucket(key) {
  let b = pieces.get(key);
  if (!b) {
    b = { edges: [], nodes: [], reach: new Uint8Array(9) };
    pieces.set(key, b);
  }
  return b;
}

/** road surface material part of a segment */
export function surfacePart(seg) {
  if (!seg) return PART.ASPHALT;
  if (seg.type === 'runway' || seg.type === 'taxiway') return PART.CONCRETE;
  if (seg.type === 'dirt') return PART.GRAVEL;
  if (seg.type === 'alley') return PART.WORN;
  if (seg.type === 'street' && (seg.district === 'industrial' || seg.district === 'port' || seg.cls === 'narrow')) return PART.WORN;
  return PART.ASPHALT;
}

function nodeOnDeck(n) {
  for (let k = 0; k < n.segments.length; k++) if (n.segments[k].bridge) return true;
  return false;
}

// ------------------------------------------------------------------------------------------------
// LOD 0
// ------------------------------------------------------------------------------------------------

/** carriageway + sidewalks of strip edge k */
function stripEdge0(B, seg, k) {
  const strip = seg.strip;
  const p0 = strip[k];
  const p1 = strip[k + 1];
  const half = seg.half;
  const part = surfacePart(seg);
  const deck = seg.bridge;
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
  const ex = (p1.x - p0.x) / len;
  const ez = (p1.z - p0.z) / len;
  B.deck = deck ? { ax: p0.x, az: p0.z, ex, ez, len, y0: p0.y, y1: p1.y } : null;
  B.uvWorld(TILE[part]);
  const tint = part === PART.GRAVEL ? 1 : part === PART.WORN ? 1.0 : 0.96;
  B.part(part).color(tint, tint, tint);
  if (deck) {
    B.quadY(part, p0.x - p0.nx * half, p0.y, p0.z - p0.nz * half, p0.x + p0.nx * half, p0.y, p0.z + p0.nz * half, p1.x + p1.nx * half, p1.y, p1.z + p1.nz * half, p1.x - p1.nx * half, p1.y, p1.z - p1.nz * half, true);
  } else {
    B.cn = part === PART.GRAVEL ? 0.12 : 0.06;
    B.drapeQuad(part, p0.x - p0.nx * half, p0.z - p0.nz * half, p0.x + p0.nx * half, p0.z + p0.nz * half, p1.x + p1.nx * half, p1.z + p1.nz * half, p1.x - p1.nx * half, p1.z - p1.nz * half, 0, false);
    B.cn = 0;
  }
  if (seg.sidewalk) sidewalkRuns(B, seg, p0, p1, ex, ez);
}

/** both sidewalks of a strip edge: kerb stones, paving (+ tactile strip on arterials), faces */
const _cw = { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false };
const _qa = { x: 0, y: 0, z: 0, nx: 0, nz: 0, s: 0 };
const _qb = { x: 0, y: 0, z: 0, nx: 0, nz: 0, s: 0 };
const SIDE_L = [-1];
const SIDE_R = [1];
const SIDES = [-1, 1];

function lerpStrip(p0, p1, t, o) {
  o.x = p0.x + (p1.x - p0.x) * t;
  o.y = p0.y + (p1.y - p0.y) * t;
  o.z = p0.z + (p1.z - p0.z) * t;
  o.nx = p0.nx + (p1.nx - p0.nx) * t;
  o.nz = p0.nz + (p1.nz - p0.nz) * t;
  o.s = p0.s + (p1.s - p0.s) * t;
  return o;
}

/** false where a carriageway (another strip, a junction) covers the sidewalk band at t */
function bandClear(seg, p0, p1, t, side) {
  const x = p0.x + (p1.x - p0.x) * t;
  const z = p0.z + (p1.z - p0.z) * t;
  const nx = p0.nx + (p1.nx - p0.nx) * t;
  const nz = p0.nz + (p1.nz - p0.nz) * t;
  const sw = seg.sidewalkWidth;
  for (const f of [0.15, 0.5, 0.85]) {
    const l = (seg.half + sw * f) * side;
    G.roads.corridorAt(x + nx * l, z + nz * l, _cw);
    if (_cw.kind === 1) return false;
  }
  return true;
}

/**
 * sidewalk bands of one ground strip edge, cut where they would pave over a neighbouring
 * carriageway (tight junction clusters); groundAt reports the road there too
 */
function sidewalkRuns(B, seg, p0, p1, ex, ez) {
  if (B.deck) {
    sidewalkEdge0(B, seg, p0, p1, ex, ez, SIDES);
    return;
  }
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const n = Math.max(1, Math.ceil(len / 2));
  for (let side = -1; side <= 1; side += 2) {
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const clear = i < n && bandClear(seg, p0, p1, (i + 0.5) / n, side);
      if (clear && start < 0) start = i;
      if (!clear && start >= 0) {
        if (start === 0 && i === n) sidewalkEdge0(B, seg, p0, p1, ex, ez, side < 0 ? SIDE_L : SIDE_R);
        else sidewalkEdge0(B, seg, lerpStrip(p0, p1, start / n, _qa), lerpStrip(p0, p1, i / n, _qb), ex, ez, side < 0 ? SIDE_L : SIDE_R);
        start = -1;
      }
    }
  }
}

function sidewalkEdge0(B, seg, p0, p1, ex, ez, sides) {
  const half = seg.half;
  const sw = seg.sidewalkWidth;
  const curb = G.roads.curbHeight;
  const deck = !!B.deck;
  const kw = Math.min(KERB_W, sw * 0.3);
  const tact = seg.type === 'arterial' && sw >= 3;
  // unit right normal of the edge
  const rx = -ez;
  const rz = ex;
  for (const side of sides) {
    const band = (l0, l1, partId, ribbon) => {
      const a0 = (half + l0) * side;
      const a1 = (half + l1) * side;
      if (deck) {
        B.quadY(partId, p0.x + p0.nx * a0, p0.y + curb, p0.z + p0.nz * a0, p0.x + p0.nx * a1, p0.y + curb, p0.z + p0.nz * a1, p1.x + p1.nx * a1, p1.y + curb, p1.z + p1.nz * a1, p1.x + p1.nx * a0, p1.y + curb, p1.z + p1.nz * a0, true);
      } else if (ribbon) {
        B.ribbon(partId, p0.x + p0.nx * a0, p0.z + p0.nz * a0, p0.x + p0.nx * a1, p0.z + p0.nz * a1, p1.x + p1.nx * a1, p1.z + p1.nz * a1, p1.x + p1.nx * a0, p1.z + p1.nz * a0, curb + ribbon, ribbon < 0.005, 6);
      } else {
        B.drapeQuad(partId, p0.x + p0.nx * a0, p0.z + p0.nz * a0, p0.x + p0.nx * a1, p0.z + p0.nz * a1, p1.x + p1.nx * a1, p1.z + p1.nz * a1, p1.x + p1.nx * a0, p1.z + p1.nz * a0, curb, true);
      }
    };
    // kerb stones: a sampled ribbon (it stands above the ground; the paving next to it is draped)
    B.uvWorld(TILE[PART.CURB]);
    B.part(PART.CURB).color(1, 1, 1);
    band(0, kw, PART.CURB, 0.001);
    B.uvWorld(TILE[PART.SIDEWALK]);
    const sp = B.part(PART.SIDEWALK);
    sp.color(1, 1, 1);
    band(kw, sw, PART.SIDEWALK, 0);
    if (tact) {
      // yellow tactile guide strip laid over the paving
      const t0 = 0.55 * sw;
      sp.color(1.35, 1.05, 0.25);
      band(t0, t0 + 0.3, PART.SIDEWALK, 0.012);
      sp.color(1, 1, 1);
    }
    // kerb face towards the road and the back face
    const fx = -rx * side;
    const fz = -rz * side;
    const ix0 = p0.x + p0.nx * half * side;
    const iz0 = p0.z + p0.nz * half * side;
    const ix1 = p1.x + p1.nx * half * side;
    const iz1 = p1.z + p1.nz * half * side;
    B.wall(PART.CURB, ix0, iz0, ix1, iz1, curb + 0.001, -0.2, fx, fz, p0.s, TILE[PART.CURB], true, 6, KERB_RAMP);
    const ox0 = p0.x + p0.nx * (half + sw) * side;
    const oz0 = p0.z + p0.nz * (half + sw) * side;
    const ox1 = p1.x + p1.nx * (half + sw) * side;
    const oz1 = p1.z + p1.nz * (half + sw) * side;
    B.wall(PART.CURB, ox0, oz0, ox1, oz1, curb, deck ? -0.25 : -0.45, -fx, -fz, p0.s, TILE[PART.CURB], true, 6);
  }
}

/** junction asphalt + corner sidewalks of node n */
function node0(B, n) {
  const main = n.mainSegment;
  const part = surfacePart(main);
  const deck = nodeOnDeck(n);
  B.deck = deck ? { flat: n.y } : null;
  if (n.poly) {
    B.uvWorld(TILE[part]);
    const tint = part === PART.GRAVEL ? 1 : part === PART.WORN ? 1.0 : 0.96;
    B.part(part).color(tint, tint, tint);
    B.cn = deck ? 0 : part === PART.GRAVEL ? 0.12 : 0.06;
    B.drape(part, n.poly, n.poly.length >> 1, 0, deck);
    B.cn = 0;
  }
  const curb = G.roads.curbHeight;
  const arms = n.arms;
  const m = arms.length;
  for (let i = 0; i < n.corners.length; i++) {
    const c = n.corners[i];
    if (!c.poly || !c.kerb) continue;
    const A = arms[c.i];
    const Bm = arms[c.j];
    const K = c.kerb;
    const nk = K.length >> 1;
    if (nk < 2) continue;
    // offset normals of the kerb line towards the sidewalk (A's +r side at the start)
    const off = cornerOffsets(K, A.rx, A.rz, -Bm.rx, -Bm.rz);
    const kw = Math.min(KERB_W, Math.max(0.05, Math.min(A.sw || Bm.sw, Bm.sw || A.sw) * 0.3));
    B.uvWorld(TILE[PART.CURB]);
    B.part(PART.CURB).color(1, 1, 1);
    const inner = new Array(nk * 2);
    for (let q = 0; q < nk; q++) {
      inner[q * 2] = K[q * 2] + off[q * 2] * kw;
      inner[q * 2 + 1] = K[q * 2 + 1] + off[q * 2 + 1] * kw;
    }
    for (let q = 0; q + 1 < nk; q++) {
      B.drapeQuad(PART.CURB, K[q * 2], K[q * 2 + 1], K[q * 2 + 2], K[q * 2 + 3], inner[q * 2 + 2], inner[q * 2 + 3], inner[q * 2], inner[q * 2 + 1], curb, true);
    }
    // paving: inner kerb line → B outer → q → A outer
    const cp = c.poly;
    const pave = inner.slice();
    // the polygon is the kerb line followed by its outer points (B outer, [apex], A outer)
    const outer = cp.slice(K.length);
    for (let q = 0; q < outer.length; q++) pave.push(outer[q]);
    B.uvWorld(TILE[PART.SIDEWALK]);
    B.part(PART.SIDEWALK).color(1, 1, 1);
    B.drape(PART.SIDEWALK, pave, pave.length >> 1, curb, true);
    // kerb faces along the kerb line (facing the road = against the offset normal)
    let u = 0;
    for (let q = 0; q + 1 < nk; q++) {
      const ax = K[q * 2];
      const az = K[q * 2 + 1];
      const bx = K[q * 2 + 2];
      const bz = K[q * 2 + 3];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.01) continue;
      let fx = (bz - az) / l;
      let fz = -(bx - ax) / l;
      const ox = (off[q * 2] + off[q * 2 + 2]) * 0.5;
      const oz = (off[q * 2 + 1] + off[q * 2 + 3]) * 0.5;
      if (fx * ox + fz * oz > 0) {
        fx = -fx;
        fz = -fz;
      }
      B.wall(PART.CURB, ax, az, bx, bz, curb, -0.03, fx, fz, u, TILE[PART.CURB], true, 0, KERB_RAMP);
      u += l;
    }
    // back faces along the outer line
    const mx = (K[0] + K[K.length - 2]) * 0.5;
    const mz = (K[1] + K[K.length - 1]) * 0.5;
    for (let q = 0; q + 1 < outer.length >> 1; q++) {
      const ax = outer[q * 2];
      const az = outer[q * 2 + 1];
      const bx = outer[q * 2 + 2];
      const bz = outer[q * 2 + 3];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.01) continue;
      let fx = (bz - az) / l;
      let fz = -(bx - ax) / l;
      if (fx * ((ax + bx) * 0.5 - mx) + fz * ((az + bz) * 0.5 - mz) < 0) {
        fx = -fx;
        fz = -fz;
      }
      B.wall(PART.CURB, ax, az, bx, bz, curb, deck ? -0.25 : -0.35, fx, fz, 0, TILE[PART.CURB], true);
    }
  }
  // dead ends: sidewalk end caps
  if (m === 1 && arms[0].sw > 0) {
    const A = arms[0];
    for (let side = -1; side <= 1; side += 2) {
      const ax = A.sx + A.rx * A.half * side;
      const az = A.sz + A.rz * A.half * side;
      const bx = A.sx + A.rx * (A.half + A.sw) * side;
      const bz = A.sz + A.rz * (A.half + A.sw) * side;
      B.wall(PART.CURB, ax, az, bx, bz, curb, -0.3, -A.tx, -A.tz, 0, TILE[PART.CURB], true);
    }
  }
}

/** unit offset normals (miter) of a kerb polyline towards the sidewalk side */
function cornerOffsets(K, sx, sz, ex, ez) {
  const n = K.length >> 1;
  const out = new Float64Array(n * 2);
  // segment normals oriented like the start normal
  const segN = [];
  let sigma = 0;
  for (let q = 0; q + 1 < n; q++) {
    const dx = K[q * 2 + 2] - K[q * 2];
    const dz = K[q * 2 + 3] - K[q * 2 + 1];
    const l = Math.hypot(dx, dz) || 1;
    let nx = -dz / l;
    let nz = dx / l;
    if (sigma === 0) sigma = nx * sx + nz * sz >= 0 ? 1 : -1;
    nx *= sigma;
    nz *= sigma;
    segN.push(nx, nz);
  }
  const sl = Math.hypot(sx, sz) || 1;
  out[0] = sx / sl;
  out[1] = sz / sl;
  const el = Math.hypot(ex, ez) || 1;
  out[(n - 1) * 2] = ex / el;
  out[(n - 1) * 2 + 1] = ez / el;
  for (let q = 1; q + 1 < n; q++) {
    const ax = segN[(q - 1) * 2];
    const az = segN[(q - 1) * 2 + 1];
    const bx = segN[q * 2];
    const bz = segN[q * 2 + 1];
    let mx = ax + bx;
    let mz = az + bz;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) {
      mx = ax;
      mz = az;
    } else {
      mx /= ml;
      mz /= ml;
    }
    const c = mx * ax + mz * az;
    const s = 1 / Math.max(0.35, c);
    out[q * 2] = mx * s;
    out[q * 2 + 1] = mz * s;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// LOD 1 / 2 (vertex coloured, one part)
// ------------------------------------------------------------------------------------------------

function farColor(B, part, k = 1) {
  const c = FAR_COL[part] || FAR_COL[0];
  B.part(PART.FAR).color(c[0] * k, c[1] * k, c[2] * k);
}

function stripEdgeFar(B, seg, k) {
  const lod = B.lod;
  if (lod >= 2 && (seg.type === 'alley' || seg.type === 'dirt')) return;
  const strip = seg.strip;
  const p0 = strip[k];
  const p1 = strip[k + 1];
  const half = seg.half;
  const part = surfacePart(seg);
  B.uvWorld(1);
  if (seg.bridge) {
    farColor(B, PART.CONCRETE, 0.8);
    const lift = 0;
    B.quadY(PART.FAR, p0.x - p0.nx * half, p0.y + lift, p0.z - p0.nz * half, p0.x + p0.nx * half, p0.y + lift, p0.z + p0.nz * half, p1.x + p1.nx * half, p1.y + lift, p1.z + p1.nz * half, p1.x - p1.nx * half, p1.y + lift, p1.z - p1.nz * half);
    if (seg.sidewalk && lod === 1) {
      farColor(B, PART.SIDEWALK);
      const w = half + seg.sidewalkWidth;
      for (let side = -1; side <= 1; side += 2) {
        const a = half * side;
        const b = w * side;
        B.quadY(PART.FAR, p0.x + p0.nx * a, p0.y + 0.15, p0.z + p0.nz * a, p0.x + p0.nx * b, p0.y + 0.15, p0.z + p0.nz * b, p1.x + p1.nx * b, p1.y + 0.15, p1.z + p1.nz * b, p1.x + p1.nx * a, p1.y + 0.15, p1.z + p1.nz * a);
      }
    }
    return;
  }
  B.deck = null;
  farColor(B, part, seg.type === 'expressway' ? 1.08 : 1);
  B.drapeQuad(PART.FAR, p0.x - p0.nx * half, p0.z - p0.nz * half, p0.x + p0.nx * half, p0.z + p0.nz * half, p1.x + p1.nx * half, p1.z + p1.nz * half, p1.x - p1.nx * half, p1.z - p1.nz * half, 0, false);
  if (seg.sidewalk && lod === 1) {
    farColor(B, PART.SIDEWALK);
    const w = half + seg.sidewalkWidth;
    for (let side = -1; side <= 1; side += 2) {
      const a = half * side;
      const b = w * side;
      B.drapeQuad(PART.FAR, p0.x + p0.nx * a, p0.z + p0.nz * a, p0.x + p0.nx * b, p0.z + p0.nz * b, p1.x + p1.nx * b, p1.z + p1.nz * b, p1.x + p1.nx * a, p1.z + p1.nz * a, 0, false);
    }
  }
}

function nodeFar(B, n) {
  const main = n.mainSegment;
  if (B.lod >= 2 && main && (main.type === 'alley' || main.type === 'dirt')) return;
  const deck = nodeOnDeck(n);
  B.deck = deck ? { flat: n.y } : null;
  B.uvWorld(1);
  if (n.poly) {
    farColor(B, deck ? PART.CONCRETE : surfacePart(main), deck ? 0.8 : 1);
    B.drape(PART.FAR, n.poly, n.poly.length >> 1, 0, false);
  }
  if (B.lod === 1) {
    farColor(B, PART.SIDEWALK);
    for (let i = 0; i < n.corners.length; i++) {
      const c = n.corners[i];
      if (c.poly) B.drape(PART.FAR, c.poly, c.poly.length >> 1, deck ? 0.15 : 0, false);
    }
  }
  B.deck = null;
}

// ------------------------------------------------------------------------------------------------
// chunk build
// ------------------------------------------------------------------------------------------------

function* buildChunk(chunk, lod, b) {
  const B = new Builder(chunk, lod);
  const t0 = performance.now();
  let work = 0;
  B.deadline = performance.now() + SLICE_MS;
  const slice = function* () {
    const now = performance.now();
    if (now > B.deadline) {
      const used = now - (B.deadline - SLICE_MS);
      if (used > stats.sliceMax) stats.sliceMax = used;
      stats.slices++;
      if (used > 6) stats.slicesLong++;
      work += used;
      yield;
      B.deadline = performance.now() + SLICE_MS;
    }
  };
  const item = (t, what) => {
    const dt = performance.now() - t;
    if (dt > stats.itemMax) {
      stats.itemMax = dt;
      stats.itemWhat = what();
    }
  };
  for (let e = 0; e < b.edges.length; e++) {
    const { seg, k } = b.edges[e];
    const ti = performance.now();
    if (lod === 0) {
      stripEdge0(B, seg, k);
      if (seg.bridge) bridgeEdge(B, seg, k);
      else edgeFurniture(B, seg, k);
      B.deck = null;
      markEdge(B, seg, k);
    } else if (!sdfSegment(seg)) {
      // ground roads beyond the near ring are painted by the terrain (rm_sdf.js)
      if (lod === 1 || seg.type !== 'dirt') stripEdgeFar(B, seg, k);
      if (seg.bridge) bridgeEdge(B, seg, k);
    }
    B.deck = null;
    item(ti, () => 'edge ' + seg.id + ':' + k + ' ' + seg.type + (seg.bridge ? ':' + seg.bridgeKind : '') + ' lod' + lod + ' len ' + Math.round(Math.hypot(seg.strip[k + 1].x - seg.strip[k].x, seg.strip[k + 1].z - seg.strip[k].z)));
    yield* slice();
  }
  for (let i = 0; i < b.nodes.length; i++) {
    const n = b.nodes[i];
    const ti = performance.now();
    if (lod === 0) {
      node0(B, n);
      B.deck = null;
      markNode(B, n);
    } else if (!sdfNode(n, G.world.heightAt.bind(G.world))) nodeFar(B, n);
    bridgeNode(B, n);
    B.deck = null;
    item(ti, () => 'node ' + n.segments.length + ' lod' + lod + ' poly ' + (n.poly ? n.poly.length / 2 : 0));
    yield* slice();
  }
  const geos = [];
  for (let i = 0; i < B.parts.length; i++) {
    const p = B.parts[i];
    if (!p || p.empty) continue;
    const tg = performance.now();
    geos.push({ part: i, geo: p.build(true) });
    if (performance.now() - tg > stats.geoMs) stats.geoMs = performance.now() - tg;
    yield* slice();
  }
  const collision = B.col ? B.col.take() : null;
  const ms = performance.now() - t0;
  stats.builds[lod]++;
  stats.lastMs = work + (performance.now() - (B.deadline - SLICE_MS));
  if (stats.lastMs > stats.maxMs) stats.maxMs = stats.lastMs;
  void ms;
  return { geos, collision, builder: B };
}

function release(d) {
  for (let i = 0; i < d.handles.length; i++) {
    const h = d.handles[i];
    batches[h.part].remove(h.h);
  }
  d.handles.length = 0;
  d.tris = 0;
}

// ------------------------------------------------------------------------------------------------
// materials
// ------------------------------------------------------------------------------------------------

function averageColor(tex, out) {
  try {
    const img = tex && tex.image;
    if (!img) return out;
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (img.data && img.width) {
      // DataTexture: average a sparse sample of the pixels
      const d = img.data;
      let r = 0;
      let g = 0;
      let bl = 0;
      let n = 0;
      const stride = Math.max(4, Math.floor(d.length / 4 / 512) * 4);
      for (let i = 0; i + 2 < d.length; i += stride) {
        r += d[i];
        g += d[i + 1];
        bl += d[i + 2];
        n++;
      }
      if (n) out.setRGB(r / n / 255, g / n / 255, bl / n / 255, THREE.SRGBColorSpace);
      return out;
    }
    ctx.drawImage(img, 0, 0, 4, 4);
    const d = ctx.getImageData(0, 0, 4, 4).data;
    let r = 0;
    let g = 0;
    let bl = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      bl += d[i + 2];
    }
    const n = (d.length / 4) * 255;
    out.setRGB(r / n, g / n, bl / n, THREE.SRGBColorSpace);
  } catch (_) {
    /* keep the fallback colour */
  }
  return out;
}

/** clone of a library material with the terrain geomorph and a depth bias */
function roadMaterial(key, opts, offset, extra) {
  const base = G.materials.get(key, Object.assign({ vertexColors: true }, opts || {}));
  const m = G.materials.clone ? G.materials.clone(base) : base.clone();
  patchMorph(m, extra);
  if (offset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = offset[0];
    m.polygonOffsetUnits = offset[1];
  }
  return m;
}

function patchMorph(m, extra) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = function (shader, renderer) {
    if (prev) prev.call(this, shader, renderer);
    if (G.terrain && G.terrain.morphShader) G.terrain.morphShader(shader);
    if (extra) extra(shader);
  };
  m.customProgramCacheKey = function () {
    return (prevKey ? prevKey.call(this) : '') + '|rmMorph' + (extra ? '|' + extra.key : '');
  };
  m.needsUpdate = true;
  return m;
}

/** markings: fade out towards the LOD 0 ring edge */
const fadeUniform = { value: new THREE.Vector2(170, 280) };
function markFade(shader) {
  shader.uniforms.uRmFade = fadeUniform;
  shader.fragmentShader = 'uniform vec2 uRmFade;\n' + shader.fragmentShader.replace(
    '#include <alphatest_fragment>',
    'diffuseColor.a *= 1.0 - smoothstep(uRmFade.x, uRmFade.y, length(vViewPosition));\n#include <alphatest_fragment>'
  );
}
markFade.key = 'fade';

/** large surfaces: a second, rotated and scaled tap of the colour map hides the tile repeat */
function antiTile(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <map_fragment>',
    '#ifdef USE_MAP\n  diffuseColor *= mix(texture2D(map, vMapUv), texture2D(map, mat2(0.8, 0.6, -0.6, 0.8) * vMapUv * 0.47 + vec2(0.31, 0.17)), 0.5);\n#endif'
  );
}
antiTile.key = 'antitile';

function createBatches() {
  const T = G.textures;
  const tileOf = (k, d) => {
    try {
      const m = T.meta(k);
      return m && m.tile > 0 ? m.tile : d;
    } catch (_) {
      return d;
    }
  };
  TILE[PART.ASPHALT] = tileOf('asphalt', 4);
  TILE[PART.WORN] = tileOf('asphalt_worn', 4);
  TILE[PART.CONCRETE] = tileOf('concrete', 4);
  TILE[PART.GRAVEL] = tileOf('gravel', 3);
  TILE[PART.SIDEWALK] = tileOf('sidewalk', 2);
  TILE[PART.CURB] = tileOf('curb', 1);
  TILE[PART.STRUCT] = tileOf('concrete', 4);
  TILE[PART.METAL] = tileOf('metal_painted', 2);
  const col = (k, fb) => averageColor(T.get(k), new THREE.Color(fb));
  const asph = col('asphalt', 0x2f3033);
  const worn = col('asphalt_worn', 0x3a3a3a);
  const conc = col('concrete', 0x8a8a86);
  const grav = col('gravel', 0x7a705f);
  const side = col('sidewalk', 0xa4a29a);
  FAR_COL[PART.ASPHALT] = [asph.r, asph.g, asph.b];
  FAR_COL[PART.WORN] = [worn.r, worn.g, worn.b];
  FAR_COL[PART.CONCRETE] = [conc.r, conc.g, conc.b];
  FAR_COL[PART.GRAVEL] = [grav.r, grav.g, grav.b];
  FAR_COL[PART.SIDEWALK] = [side.r, side.g, side.b];

  const ground = [-1, -4];
  const mats = [];
  mats[PART.ASPHALT] = roadMaterial('asphalt', null, ground, antiTile);
  mats[PART.WORN] = roadMaterial('asphalt_worn', null, ground, antiTile);
  mats[PART.CONCRETE] = roadMaterial('concrete', null, ground, antiTile);
  mats[PART.GRAVEL] = roadMaterial('gravel', null, ground);
  mats[PART.SIDEWALK] = roadMaterial('sidewalk', null, [-1, -2]);
  mats[PART.CURB] = roadMaterial('curb', null, [-1, -2]);
  const mk = G.materials.get('road_markings');
  const mark = G.materials.clone ? G.materials.clone(mk) : mk.clone();
  mark.vertexColors = true;
  mark.transparent = true;
  mark.depthWrite = false;
  mark.polygonOffset = true;
  mark.polygonOffsetFactor = -2;
  mark.polygonOffsetUnits = -8;
  patchMorph(mark, markFade);
  mats[PART.MARK] = mark;
  mats[PART.STRUCT] = roadMaterial('concrete', null, null);
  mats[PART.METAL] = roadMaterial('metal_painted', { roughness: 0.55 }, null);
  mats[PART.METAL].side = THREE.DoubleSide;
  const far = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  far.name = 'road_far';
  if (G.materials.applyWetness) {
    try {
      G.materials.applyWetness(far, { snow: true });
    } catch (_) {
      /* optional */
    }
  }
  patchMorph(far);
  mats[PART.FAR] = far;

  const opts = [];
  // start capacities = measured peak (welded vertices, indices per vertex) over a tour of every
  // built-up district centre plus a 230 m hop at each, at the phone rings (lod0 160-180 m: both
  // peak alike) × 1.1 × 1.15. VarBatch compacts before it grows and a pool that had to grow
  // shrinks back once its chunks are gone, so a session stays at these sizes. Larger near rings
  // (desktop presets) scale as measured: the same drive at lod0 280 m peaks at 1.72× the 180 m
  // vertex count ≈ (280 / 180)^1.25. Bridges / elevated roads (structures, metal), the airport
  // (concrete) and the far field depend on the district more than on the ring.
  //   peaks at 180 m: asphalt 85.7k / 215k, worn 79.2k / 176k, concrete 8.1k / 21k, gravel
  //   7.4k / 12k, sidewalk 79.3k / 162k, curb 80.2k / 174k, markings 63.3k / 98k, structures
  //   34.2k / 94k, metal 31.5k / 62k, far 10.0k / 26k
  const r0 = (G.chunks.radii && G.chunks.radii.lod0) || CONFIG.LOD0_RADIUS;
  const k = 1.15 * Math.min(2.6, Math.max(1, Math.pow(r0 / 180, 1.25)));
  // Phones start at 40 % of that (a residential neighbourhood fills about a quarter: 23 MB of
  // pool, CPU and GPU each, were 78 % empty at the spawn) and jump to the full size in one step
  // when a dense district needs it; the pool shrinks back after leaving (VarBatch._shrink).
  // (the five street pools only: 80 % of the bytes; the small pools follow the district, not the
  // ring, and would grow and shrink at every other neighbourhood)
  const lean = G.quality && G.quality.touch ? 0.4 : 1;
  const cap = (v, ipv, extra, f = 1) =>
    Object.assign({ verts: Math.ceil(v * k * f), indices: Math.ceil(v * k * ipv * f), growVerts: Math.ceil(v * k), growIndices: Math.ceil(v * k * ipv) }, extra);
  opts[PART.ASPHALT] = cap(94000, 2.65, null, lean);
  opts[PART.WORN] = cap(87000, 2.35, null, lean);
  opts[PART.CONCRETE] = cap(12000, 2.8);
  opts[PART.GRAVEL] = cap(10000, 2);
  opts[PART.SIDEWALK] = cap(87000, 2.15, null, lean);
  opts[PART.CURB] = cap(88000, 2.3, null, lean);
  opts[PART.MARK] = cap(70000, 1.65, { renderOrder: 1 }, lean);
  opts[PART.STRUCT] = cap(40000, 2.9, { castShadow: true });
  opts[PART.METAL] = cap(36000, 2.1, { castShadow: true });
  opts[PART.FAR] = cap(13000, 2.8, { instances: 256 });
  const names = ['asphalt', 'worn', 'concrete', 'gravel', 'sidewalk', 'curb', 'markings', 'structures', 'metal', 'far'];
  batches = [];
  for (let i = 0; i < PART_COUNT; i++) batches.push(new VarBatch(names[i], mats[i], root, opts[i] || {}));
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

const COL_TRIS = 2000;

/** splits {vertices, indices} into pieces of ≤ maxTris triangles with compacted vertex arrays */
function splitCollision(c, maxTris) {
  const nt = c.indices.length / 3;
  if (nt <= maxTris) return [c];
  const out = [];
  const remap = new Int32Array(c.vertices.length / 3).fill(-1);
  for (let t0 = 0; t0 < nt; t0 += maxTris) {
    const t1 = Math.min(nt, t0 + maxTris);
    const idx = new Uint32Array((t1 - t0) * 3);
    const used = [];
    for (let i = t0 * 3; i < t1 * 3; i++) {
      const v = c.indices[i];
      if (remap[v] < 0) {
        remap[v] = used.length;
        used.push(v);
      }
      idx[i - t0 * 3] = remap[v];
    }
    const vert = new Float32Array(used.length * 3);
    for (let k = 0; k < used.length; k++) {
      const v = used[k];
      vert[k * 3] = c.vertices[v * 3];
      vert[k * 3 + 1] = c.vertices[v * 3 + 1];
      vert[k * 3 + 2] = c.vertices[v * 3 + 2];
      remap[v] = -1;
    }
    out.push({ vertices: vert, indices: idx });
  }
  return out;
}

/**
 * Sizes of the road distance field per quality (world 16384 m: 4096² = 4 m texels, 2048² = 8 m):
 *   desktop medium / high / ultra   one RG8 4096² texture (carriageway + sidewalk)
 *   medium on phones                two R8 textures: carriageway 4096² (an 8 m texel cannot hold a
 *                                   6 m carriageway, see rm_sdf.js) and the sidewalk as the
 *                                   difference to it at 2048² (28 MB instead of 45 MB)
 *   low                             one RG8 2048² texture: R the carriageway, with streets
 *                                   narrower than the texel painted LOW_MIN_HALF wide so they stay
 *                                   continuous strips, G the sidewalk as the difference to it
 */
const LOW_MIN_HALF = 4.4;
function sdfPlan() {
  const Q = G.quality;
  const lvl = Q ? Q.level : 'high';
  if (lvl === 'low') return { size: 2048, walkSize: 0, minHalf: LOW_MIN_HALF };
  if (Q && Q.get && Q.get('atlasSize') < 0.99) return { size: 4096, walkSize: 2048, minHalf: 0 };
  return { size: 4096, walkSize: 0, minHalf: 0 };
}

function sdfTexture(data, size, format, name) {
  const tex = new THREE.DataTexture(data, size, size, format, THREE.UnsignedByteType);
  tex.name = name;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  // the CPU copy is only needed for the upload
  tex.onUpdate = () => {
    tex.image = { data: null, width: size, height: size };
  };
  return tex;
}

/** builds the whole-world road distance field (sliced while loading) and hands it to the terrain */
async function buildSdf() {
  if (!G.terrain || !G.terrain.setRoads) return;
  const t0 = performance.now();
  const plan = sdfPlan();
  const heightAt = G.world.heightAt.bind(G.world);
  let t = performance.now();
  const run = async (size, opts) => {
    const it = buildRoadSdf(G.roads, HALF, size, heightAt, opts);
    for (;;) {
      const r = it.next();
      if (r.done) return r.value;
      if (performance.now() - t > 40) {
        await new Promise((res) => setTimeout(res, 0));
        t = performance.now();
      }
    }
  };
  let tex;
  let walk = null;
  let dmax;
  let range = 0;
  let shrink = 0;
  if (plan.walkSize > 0) {
    // two passes: the carriageway at full size, the sidewalk as a difference to it at half size
    const a = await run(plan.size, { channel: 0 });
    const b = await run(plan.walkSize, { delta: true });
    tex = sdfTexture(a.data, plan.size, THREE.RedFormat, 'roads:sdf');
    walk = sdfTexture(b.data, plan.walkSize, THREE.RedFormat, 'roads:sdf:walk');
    dmax = a.dmax;
    range = b.range;
  } else if (plan.minHalf > 0) {
    const a = await run(plan.size, { delta: 'rg', minHalf: plan.minHalf });
    tex = sdfTexture(a.data, plan.size, THREE.RGFormat, 'roads:sdf');
    dmax = a.dmax;
    range = a.range;
    // under the road meshes of LOD 0 chunks the paint steps back to the narrowest real street
    let narrow = plan.minHalf;
    const segs = G.roads.segments;
    for (let i = 0; i < segs.length; i++) if (segs[i].half > 0 && segs[i].half < narrow && sdfSegment(segs[i])) narrow = segs[i].half;
    shrink = plan.minHalf - narrow;
  } else {
    const a = await run(plan.size);
    tex = sdfTexture(a.data, plan.size, THREE.RGFormat, 'roads:sdf');
    dmax = a.dmax;
  }
  for (const old of sdfTex) old.dispose();
  sdfTex = walk ? [tex, walk] : [tex];
  G.terrain.setRoads(tex, new THREE.Color(FAR_COL[PART.ASPHALT][0], FAR_COL[PART.ASPHALT][1], FAR_COL[PART.ASPHALT][2]), new THREE.Color(FAR_COL[PART.SIDEWALK][0], FAR_COL[PART.SIDEWALK][1], FAR_COL[PART.SIDEWALK][2]), dmax, walk, range, shrink);
  stats.sdfMs = Math.round(performance.now() - t0);
  stats.sdfSize = plan.size;
  stats.sdfWalkSize = plan.walkSize || plan.size;
  stats.sdfMinHalf = plan.minHalf;
  stats.sdfLayout = walk ? 'split' : range > 0 ? 'rg+delta' : 'rg';
}

const provider = {
  name: 'roadmesh',
  order: 48,
  *setLOD(chunk, lod) {
    let d = chunk.data.roadmesh;
    if (!d) d = chunk.data.roadmesh = { handles: [], collision: null, colParts: null, colliders: [], colJob: null, lod: -1, tris: 0 };
    const b = pieces.get(chunk.key);
    if (lod < 0 || !b) {
      release(d);
      d.collision = null;
      d.lod = -1;
      return;
    }
    yield;
    if (lod === 0) {
      // the 4 m height tiles this chunk samples are filled in slices first (a cold tile costs
      // ≈ 10–20 ms in one go)
      const SIDE = CONFIG.CHUNKS_PER_SIDE;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const cx = chunk.cx + dx;
          const cz = chunk.cz + dz;
          if (cx < 0 || cz < 0 || cx >= SIDE || cz >= SIDE) continue;
          if ((dx || dz) && !b.reach[(dx + 1) * 3 + dz + 1]) continue;
          yield* tileJob(cx, cz);
        }
      }
    }
    const built = yield* buildChunk(chunk, lod, b);
    const ta = performance.now();
    release(d);
    for (let i = 0; i < built.geos.length; i++) {
      const g = built.geos[i];
      const h = batches[g.part].add(g.geo);
      if (h) {
        d.handles.push({ part: g.part, h });
        d.tris += h.indices / 3;
      }
      g.geo.dispose();
    }
    built.builder.release();
    d.collision = built.collision;
    d.colParts = null;
    d.lod = lod;
    if (performance.now() - ta > stats.addMs) stats.addMs = performance.now() - ta;
  },
  setPhysics(chunk, active) {
    const d = chunk.data.roadmesh;
    if (!d) return;
    if (d.colJob) {
      d.colJob.cancel();
      d.colJob = null;
    }
    for (let i = 0; i < d.colliders.length; i++) G.physics.remove(d.colliders[i]);
    d.colliders.length = 0;
    if (!active || !d.collision) return;
    if (!d.colParts) d.colParts = splitCollision(d.collision, COL_TRIS);
    const parts = d.colParts;
    const make = (p) => {
      const t0 = performance.now();
      const RAPIER = G.physics.RAPIER;
      const desc = RAPIER.ColliderDesc.trimesh(p.vertices, p.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.9);
      d.colliders.push(G.physics.addStatic(desc, { pos: { x: chunk.x0, y: 0, z: chunk.z0 }, groups: 'TERRAIN' }));
      const ms = performance.now() - t0;
      stats.colliders++;
      if (ms > stats.colliderMs) stats.colliderMs = ms;
    };
    // one trimesh piece per job step: a dense downtown chunk never stalls a frame
    if (!G.jobs || parts.length <= 1) {
      for (let i = 0; i < parts.length; i++) make(parts[i]);
      return;
    }
    d.colJob = G.jobs.add(
      function* () {
        for (let i = 0; i < parts.length; i++) {
          make(parts[i]);
          yield;
        }
      },
      { priority: 3 },
    );
  },
};

export const roadmesh = registerSystem({
  name: 'roadmesh',
  order: 48,

  async init() {
    const roads = G.roads;
    pieces.clear();
    for (let i = 0; i < roads.segments.length; i++) {
      const seg = roads.segments[i];
      for (let k = 0; k < seg.strip.length - 1; k++) {
        const a = seg.strip[k];
        const c = seg.strip[k + 1];
        bucket(chunkKeyOf((a.x + c.x) * 0.5, (a.z + c.z) * 0.5)).edges.push({ seg, k });
      }
    }
    for (let i = 0; i < roads.nodes.length; i++) {
      const n = roads.nodes[i];
      bucket(chunkKeyOf(n.x, n.z)).nodes.push(n);
    }
    // neighbouring chunks each bucket's pieces reach into (their height tiles are prefilled)
    const mark = (b, key, x, z, r) => {
      const cx = Math.floor(key / 64);
      const cz = key % 64;
      const x0 = cx * CHUNK - HALF;
      const z0 = cz * CHUNK - HALF;
      const ix = x - r < x0 ? 0 : x + r > x0 + CHUNK ? 2 : 1;
      const iz = z - r < z0 ? 0 : z + r > z0 + CHUNK ? 2 : 1;
      b.reach[ix * 3 + iz] = 1;
      b.reach[ix * 3 + 1] = 1;
      b.reach[3 + iz] = 1;
    };
    for (const [key, b] of pieces) {
      for (const e of b.edges) {
        const r = e.seg.half + (e.seg.sidewalk ? e.seg.sidewalkWidth : 0) + 3;
        mark(b, key, e.seg.strip[e.k].x, e.seg.strip[e.k].z, r);
        mark(b, key, e.seg.strip[e.k + 1].x, e.seg.strip[e.k + 1].z, r);
      }
      for (const n of b.nodes) mark(b, key, n.x, n.z, 30);
    }
    root = new THREE.Group();
    root.name = 'roads';
    root.matrixAutoUpdate = false;
    G.scene.add(root);
    this.root = root;
    createBatches();
    markInit();
    bridgeInit();
    const rad = G.chunks.radii || {};
    const r0 = rad.lod0 || CONFIG.LOD0_RADIUS;
    fadeUniform.value.set(r0 * 0.5, r0 * 0.85);
    G.events.on('quality:change', () => {
      const r = (G.chunks.radii && G.chunks.radii.lod0) || r0;
      fadeUniform.value.set(r * 0.5, r * 0.85);
    });
    await buildSdf();
    G.chunks.registerProvider(provider);
    G.events.on('world:heights', () => G.chunks.registerProvider(provider));
  },

  /** piecesInChunk(cx, cz) → {edges: [{seg, k}], nodes: [node]} | null — what this chunk draws. */
  piecesInChunk(cx, cz) {
    return pieces.get(cx * 64 + cz) || null;
  },

  /** profileEdge(segmentId, k, reps) → per-call ms of the near-LOD build of one strip edge (debug) */
  profileEdge(id, k, reps = 5) {
    const seg = G.roads.segments[id];
    const p = seg.strip[k];
    const cx = Math.floor((p.x + HALF) / CHUNK);
    const cz = Math.floor((p.z + HALF) / CHUNK);
    const chunk = G.chunks.at(p.x, p.z) || { cx, cz, key: cx * 64 + cz, x0: cx * CHUNK - HALF, z0: cz * CHUNK - HALF, x1: (cx + 1) * CHUNK - HALF, z1: (cz + 1) * CHUNK - HALF, data: {} };
    const out = [];
    for (let r = 0; r < reps; r++) {
      const B = new Builder(chunk, 0);
      const t0 = performance.now();
      stripEdge0(B, seg, k);
      const t1 = performance.now();
      out.push(+(t1 - t0).toFixed(2));
      B.release();
    }
    return out;
  },

  /**
   * sdfSelfTest() → {fineGaps, coarseGaps, lowGaps, splitErr, lowWalkErr, coarseErr} (tests): one
   * bent 6.5 m street with 2.5 m sidewalks through the field layouts of buildSdf, read back with
   * bilinear filtering like the terrain shader. *Gaps: share of centre-line points that are not
   * carriageway in the 4 m field / the plain 8 m field / the 8 m field of the low preset; *Err:
   * largest distance (m) of the reconstructed outer sidewalk edge from the real one — 4 m
   * carriageway + 8 m difference field (phones, medium), low preset, plain 8 m field.
   */
  sdfSelfTest() {
    const H = 256;
    const w = 2.5;
    const seg = { strip: [{ x: -200, z: -150 }, { x: 0, z: 10 }, { x: 200, z: 120 }], half: 3.25, sidewalk: true, sidewalkWidth: w, type: 'street', bridge: false };
    const roads = { segments: [seg], nodes: [] };
    const run = (size, opts) => {
      const it = buildRoadSdf(roads, H, size, null, opts);
      for (;;) {
        const r = it.next();
        if (r.done) return r.value;
      }
    };
    // bilinear read of one channel (clamped at the border), as a byte value
    const read = (f, ch, x, z) => {
      const n = f.size;
      const u = Math.min(n - 1.001, Math.max(0, ((x + H) / (2 * H)) * n - 0.5));
      const v = Math.min(n - 1.001, Math.max(0, ((z + H) / (2 * H)) * n - 0.5));
      const i = u | 0;
      const j = v | 0;
      const fu = u - i;
      const fv = v - j;
      const c = f.channels;
      const at = (a, b) => f.data[(b * n + a) * c + ch];
      return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
    };
    const dist = (f, ch, x, z) => ((read(f, ch, x, z) - 128) * f.dmax) / 127;
    const diff = (f, ch, x, z) => (read(f, ch, x, z) / 255 - 1) * f.range;
    const fine = run(128, { channel: 0 });
    const delta = run(64, { delta: true });
    const coarse = run(64);
    const low = run(64, { delta: 'rg', minHalf: LOW_MIN_HALF });
    const out = { fineGaps: 0, coarseGaps: 0, lowGaps: 0, splitErr: 0, lowWalkErr: 0, coarseErr: 0 };
    let n = 0;
    for (let k = 0; k + 1 < seg.strip.length; k++) {
      const a = seg.strip[k];
      const b = seg.strip[k + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const ux = (b.x - a.x) / L;
      const uz = (b.z - a.z) / L;
      // (away from the ends and the bend: straight edges only)
      for (let t = 30; t < L - 30; t += 1) {
        const x = a.x + ux * t;
        const z = a.z + uz * t;
        n++;
        if (dist(fine, 0, x, z) >= 0) out.fineGaps++;
        if (dist(coarse, 0, x, z) >= 0) out.coarseGaps++;
        if (dist(low, 0, x, z) >= 0) out.lowGaps++;
        for (let side = -1; side <= 1; side += 2) {
          const e = seg.half + w;
          const ex = x - uz * e * side;
          const ez = z + ux * e * side;
          out.splitErr = Math.max(out.splitErr, Math.abs(dist(fine, 0, ex, ez) + diff(delta, 0, ex, ez)));
          out.coarseErr = Math.max(out.coarseErr, Math.abs(dist(coarse, 1, ex, ez)));
          // low: the sidewalk follows the widened carriageway at its own width
          const e2 = Math.max(e, LOW_MIN_HALF + 1.5) - Math.max(seg.half, LOW_MIN_HALF);
          out.lowWalkErr = Math.max(out.lowWalkErr, Math.abs(-diff(low, 1, ex, ez) - e2));
        }
      }
    }
    out.fineGaps /= n;
    out.coarseGaps /= n;
    out.lowGaps /= n;
    return out;
  },

  /** profileNodes(lod, top) → the `top` slowest far-LOD junction builds [{id, ms, poly, sdf}] (debug) */
  profileNodes(lod = 2, top = 5) {
    const out = [];
    const hAt = G.world.heightAt.bind(G.world);
    for (const n of G.roads.nodes) {
      const cx = Math.floor((n.x + HALF) / CHUNK);
      const cz = Math.floor((n.z + HALF) / CHUNK);
      const chunk = { cx, cz, key: cx * 64 + cz, x0: cx * CHUNK - HALF, z0: cz * CHUNK - HALF, x1: (cx + 1) * CHUNK - HALF, z1: (cz + 1) * CHUNK - HALF, data: {} };
      const B = new Builder(chunk, lod);
      const t0 = performance.now();
      const sdf = sdfNode(n, hAt);
      if (!sdf) nodeFar(B, n);
      const t1 = performance.now();
      bridgeNode(B, n);
      const t2 = performance.now();
      B.deck = null;
      B.release();
      out.push({ id: n.id, ms: +(t2 - t0).toFixed(2), far: +(t1 - t0).toFixed(2), poly: n.poly ? n.poly.length / 2 : 0, sdf, y: +(n.y - hAt(n.x, n.z)).toFixed(2) });
    }
    return out.sort((a, b) => b.ms - a.ms).slice(0, top);
  },

  /** resetStats() — clears the timing maxima (after loading, before a measurement) */
  resetStats() {
    stats.maxMs = stats.sliceMax = stats.itemMax = stats.addMs = stats.geoMs = stats.colliderMs = 0;
    stats.itemWhat = '';
    stats.slices = stats.slicesLong = 0;
  },

  /** stats() → {batches: {name: {live, verts, ...}}, builds [lod0, lod1, lod2], maxMs, sliceMax, colliders, colliderMs, drawCalls} */
  stats() {
    const out = { batches: {}, builds: stats.builds.slice(), maxMs: +stats.maxMs.toFixed(2), lastMs: +stats.lastMs.toFixed(2), sliceMax: +stats.sliceMax.toFixed(2), colliders: stats.colliders, colliderMs: +stats.colliderMs.toFixed(2), itemMax: +stats.itemMax.toFixed(2), itemWhat: stats.itemWhat, addMs: +stats.addMs.toFixed(2), geoMs: +stats.geoMs.toFixed(2), sdfMs: stats.sdfMs, sdfSize: stats.sdfSize, sdfWalkSize: stats.sdfWalkSize, sdfMinHalf: stats.sdfMinHalf, sdfLayout: stats.sdfLayout, slices: stats.slices, slicesLong: stats.slicesLong, drawCalls: 0 };
    for (const b of batches) {
      out.batches[b.name] = b.stats();
      if (b.live > 0) out.drawCalls++;
    }
    return out;
  },

  /** the BatchedMeshes (one per material part) */
  get meshes() {
    return batches.map((b) => b.mesh).filter(Boolean);
  },

  dispose() {
    try {
      if (G.chunks && G.chunks.unregisterProvider) G.chunks.unregisterProvider('roadmesh');
    } catch (_) {
      /* ignore */
    }
    for (const b of batches) b.dispose();
    batches = [];
    if (sdfTex.length) {
      if (G.terrain && G.terrain.setRoads) G.terrain.setRoads(null);
      for (const t of sdfTex) t.dispose();
      sdfTex = [];
    }
    if (root && root.parent) root.parent.remove(root);
  },
});

export default roadmesh;
void triangulate;
