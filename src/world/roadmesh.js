// MUGEN CITY — road chunk provider (G.roadmesh): road surfaces, lane markings, raised sidewalks
// with curbs, crosswalks and the sidewalk colliders.
//
// Geometry comes straight from the road graph (G.roads.segments[].strip, node polygons, corner
// polygons, crosswalks), i.e. from the same data `G.world.surfaceAt / groundAt` evaluate, so the
// meshes and the queries agree by construction.
//
//   LOD 0   asphalt (textured) + sidewalks with curbs (textured) + painted markings: 3 draw calls
//   LOD 1   one vertex-coloured mesh: asphalt + sidewalk tops
//   LOD 2   same as LOD 1, draped higher above the coarse terrain
//
// Physics: the roadway itself is the terrain heightfield (roads are flattened into the terrain,
// `heightAt` on a road is the road surface). Sidewalks (0.15 m high) get one static trimesh per
// chunk while the chunk is inside the physics radius.
//
// Each strip edge belongs to the chunk containing its midpoint, each intersection to the chunk
// containing its node.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const CHUNK = CONFIG.CHUNK;
const HALF = CONFIG.WORLD_HALF;
/** height of the visible road surface above the terrain / physical road surface per LOD */
const LIFT = [0.03, 0.2, 0.8];
/** same for roads outside the flat city (they follow the coarse terrain mesh of the LOD) */
const DRAPE = [0.03, 0.45, 1.4];
const MARK_LIFT = 0.012;
const DASH = 5;
const DASH_PERIOD = 10;
const BAY_LENGTH = 6.2;
const BAY_START = 8;
const WHITE = [0.78, 0.78, 0.76];
const YELLOW = [0.85, 0.58, 0.07];

/** @type {Map<number, {edges: any[], nodes: any[]}>} */
const pieces = new Map();
const colAsphalt = new THREE.Color(0x2f3033);
const colSidewalk = new THREE.Color(0xa4a29a);
const colDirt = new THREE.Color(0x6b553f);
let matAsphalt = null;
let matSidewalk = null;
let matMarking = null;
let matFar = null;
/** per road type: vertex colour multiplier of the asphalt texture, and flat far-LOD colour */
const typeTint = {};
const typeFar = {};

function chunkKeyOf(x, z) {
  return Math.floor((x + HALF) / CHUNK) * 64 + Math.floor((z + HALF) / CHUNK);
}

function bucket(key) {
  let b = pieces.get(key);
  if (!b) {
    b = { edges: [], nodes: [] };
    pieces.set(key, b);
  }
  return b;
}

function averageColor(tex, out) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(tex.image, 0, 0, 4, 4);
    const d = ctx.getImageData(0, 0, 4, 4).data;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    const n = (d.length / 4) * 255;
    out.setRGB(r / n, g / n, b / n, THREE.SRGBColorSpace);
  } catch (_) {
    /* keep the fallback colour */
  }
  return out;
}

/** growable indexed triangle list (positions relative to the chunk origin) */
class Geo {
  constructor(uv, color) {
    this.p = [];
    this.n = [];
    this.uv = uv ? [] : null;
    this.c = color ? [] : null;
    this.i = [];
    this.count = 0;
  }

  /** add a vertex → index */
  v(x, y, z, nx, ny, nz, u, w, col) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    if (this.uv) this.uv.push(u, w);
    if (this.c) this.c.push(col[0], col[1], col[2]);
    return this.count++;
  }

  /** triangle a, b, c, wound so that its face normal points along (nx, ny, nz) */
  tri(a, b, c, nx, ny, nz) {
    const p = this.p;
    const ux = p[b * 3] - p[a * 3];
    const uy = p[b * 3 + 1] - p[a * 3 + 1];
    const uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3];
    const vy = p[c * 3 + 1] - p[a * 3 + 1];
    const vz = p[c * 3 + 2] - p[a * 3 + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    // degenerate triangles are dropped (they would also upset the trimesh collider)
    if (cx * cx + cy * cy + cz * cz < 1e-8) return;
    const d = cx * nx + cy * ny + cz * nz;
    if (d >= 0) this.i.push(a, b, c);
    else this.i.push(a, c, b);
  }

  /** quad a-b-c-d (perimeter order) facing (nx, ny, nz) */
  quad(a, b, c, d, nx, ny, nz) {
    this.tri(a, b, c, nx, ny, nz);
    this.tri(a, c, d, nx, ny, nz);
  }

  build() {
    if (this.i.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    if (this.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    if (this.c) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    geo.setIndex(new THREE.BufferAttribute(this.count > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

/** flat horizontal quad around a centre: `hl` along (tx, tz), `hw` across */
function flatQuad(g, cx, y, cz, tx, tz, hl, hw, col) {
  const rx = -tz;
  const rz = tx;
  const a = g.v(cx - tx * hl - rx * hw, y, cz - tz * hl - rz * hw, 0, 1, 0, 0, 0, col);
  const b = g.v(cx - tx * hl + rx * hw, y, cz - tz * hl + rz * hw, 0, 1, 0, 0, 0, col);
  const c = g.v(cx + tx * hl + rx * hw, y, cz + tz * hl + rz * hw, 0, 1, 0, 0, 0, col);
  const d = g.v(cx + tx * hl - rx * hw, y, cz + tz * hl - rz * hw, 0, 1, 0, 0, 0, col);
  g.quad(a, b, c, d, 0, 1, 0);
}

function triangulate(poly) {
  const contour = [];
  for (let i = 0; i < poly.length; i += 2) contour.push(new THREE.Vector2(poly[i], poly[i + 1]));
  try {
    return THREE.ShapeUtils.triangulateShape(contour, []);
  } catch (_) {
    return [];
  }
}

function* buildChunk(chunk, lod, b) {
  const world = G.world;
  const terrain = G.terrain;
  const curb = G.roads.curbHeight;
  const ox = chunk.x0;
  const oz = chunk.z0;
  const near = lod === 0;
  const road = new Geo(near, true);
  const walk = near ? new Geo(true, false) : road;
  const mark = near ? new Geo(false, true) : null;
  const swCol = [colSidewalk.r, colSidewalk.g, colSidewalk.b];

  /** visible road surface height at a point of a segment / node */
  const surfaceY = (x, z, y, flatten) => {
    if (near) return y + LIFT[0];
    if (flatten && terrain && terrain.lodHeight) return terrain.lodHeight(x, z, lod) + DRAPE[lod];
    return y + LIFT[lod];
  };

  // ---- strips -----------------------------------------------------------------------------
  for (let e = 0; e < b.edges.length; e++) {
    if (e % 6 === 5) yield;
    const seg = b.edges[e].seg;
    const k = b.edges[e].k;
    const p0 = seg.strip[k];
    const p1 = seg.strip[k + 1];
    const half = seg.half;
    const tint = near ? typeTint[seg.type] || typeTint.street : typeFar[seg.type] || typeFar.street;
    const len = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
    const ex = (p1.x - p0.x) / len;
    const ez = (p1.z - p0.z) / len;
    const slope = (p1.y - p0.y) / len;
    const nl = 1 / Math.sqrt(1 + slope * slope);
    const nx = -slope * ex * nl;
    const nz = -slope * ez * nl;
    // roadway
    const corner = (p, side) => {
      const x = p.x + p.nx * half * side;
      const z = p.z + p.nz * half * side;
      return road.v(x - ox, surfaceY(x, z, p.y, seg.flatten), z - oz, nx, nl, nz, x / 6, z / 6, tint);
    };
    road.quad(corner(p0, -1), corner(p0, 1), corner(p1, 1), corner(p1, -1), 0, 1, 0);

    // sidewalks
    if (seg.sidewalk) {
      const sw = seg.sidewalkWidth;
      for (let side = -1; side <= 1; side += 2) {
        const ix0 = p0.x + p0.nx * half * side;
        const iz0 = p0.z + p0.nz * half * side;
        const ix1 = p1.x + p1.nx * half * side;
        const iz1 = p1.z + p1.nz * half * side;
        const ax0 = p0.x + p0.nx * (half + sw) * side;
        const az0 = p0.z + p0.nz * (half + sw) * side;
        const ax1 = p1.x + p1.nx * (half + sw) * side;
        const az1 = p1.z + p1.nz * (half + sw) * side;
        const top0 = p0.y + curb + (near ? 0 : LIFT[lod]);
        const top1 = p1.y + curb + (near ? 0 : LIFT[lod]);
        const a = walk.v(ix0 - ox, top0, iz0 - oz, 0, 1, 0, ix0 / 3, iz0 / 3, swCol);
        const c = walk.v(ax0 - ox, top0, az0 - oz, 0, 1, 0, ax0 / 3, az0 / 3, swCol);
        const d = walk.v(ax1 - ox, top1, az1 - oz, 0, 1, 0, ax1 / 3, az1 / 3, swCol);
        const f = walk.v(ix1 - ox, top1, iz1 - oz, 0, 1, 0, ix1 / 3, iz1 / 3, swCol);
        walk.quad(a, c, d, f, 0, 1, 0);
        if (near) {
          // curb face (towards the road) and outer face (away from it)
          const fx = -p0.nx * side;
          const fz = -p0.nz * side;
          const s0 = p0.s / 3;
          const s1 = p1.s / 3;
          const c0 = walk.v(ix0 - ox, top0, iz0 - oz, fx, 0, fz, s0, 0.05, swCol);
          const c1 = walk.v(ix1 - ox, top1, iz1 - oz, fx, 0, fz, s1, 0.05, swCol);
          const c2 = walk.v(ix1 - ox, p1.y - 0.05, iz1 - oz, fx, 0, fz, s1, 0, swCol);
          const c3 = walk.v(ix0 - ox, p0.y - 0.05, iz0 - oz, fx, 0, fz, s0, 0, swCol);
          walk.quad(c0, c1, c2, c3, fx, 0, fz);
          const o0 = walk.v(ax0 - ox, top0, az0 - oz, -fx, 0, -fz, s0, 0.15, swCol);
          const o1 = walk.v(ax1 - ox, top1, az1 - oz, -fx, 0, -fz, s1, 0.15, swCol);
          const o2 = walk.v(ax1 - ox, p1.y - 0.3, az1 - oz, -fx, 0, -fz, s1, 0, swCol);
          const o3 = walk.v(ax0 - ox, p0.y - 0.3, az0 - oz, -fx, 0, -fz, s0, 0, swCol);
          walk.quad(o0, o1, o2, o3, -fx, 0, -fz);
        }
      }
    }

    // markings
    if (mark && seg.type !== 'dirt') {
      const sA = p0.s;
      const sB = p1.s;
      // unit right normal of this edge (not mitred)
      const rx = -ez;
      const rz = ex;
      const at = (s, lateral, out) => {
        const t = (s - sA) / (sB - sA || 1);
        out.x = p0.x + (p1.x - p0.x) * t + rx * lateral - ox;
        out.z = p0.z + (p1.z - p0.z) * t + rz * lateral - oz;
        out.y = p0.y + (p1.y - p0.y) * t + LIFT[0] + MARK_LIFT;
        return out;
      };
      const q = { x: 0, y: 0, z: 0 };
      const line = (s0, s1, lateral, width, col) => {
        if (s1 - s0 < 0.05) return;
        const hw = width * 0.5;
        at(s0, lateral - hw, q);
        const a = mark.v(q.x, q.y, q.z, 0, 1, 0, 0, 0, col);
        at(s0, lateral + hw, q);
        const c = mark.v(q.x, q.y, q.z, 0, 1, 0, 0, 0, col);
        at(s1, lateral + hw, q);
        const d = mark.v(q.x, q.y, q.z, 0, 1, 0, 0, 0, col);
        at(s1, lateral - hw, q);
        const f = mark.v(q.x, q.y, q.z, 0, 1, 0, 0, 0, col);
        mark.quad(a, c, d, f, 0, 1, 0);
      };
      const dashed = (lateral, width, col) => {
        for (let j = Math.floor(sA / DASH_PERIOD); j * DASH_PERIOD < sB; j++) {
          const s0 = Math.max(sA, j * DASH_PERIOD + 2.5);
          const s1 = Math.min(sB, j * DASH_PERIOD + 2.5 + DASH);
          if (s1 > s0) line(s0, s1, lateral, width, col);
        }
      };
      if (seg.type === 'arterial' || seg.lanes >= 2) {
        line(sA, sB, 0, 0.25, YELLOW);
        for (let l = 1; l < seg.lanes; l++) {
          dashed(l * seg.laneWidth, 0.15, WHITE);
          dashed(-l * seg.laneWidth, 0.15, WHITE);
        }
      } else {
        dashed(0, 0.15, WHITE);
      }
      if (!seg.sidewalk) {
        line(sA, sB, half - 0.3, 0.12, WHITE);
        line(sA, sB, -(half - 0.3), 0.12, WHITE);
      }
      if (seg.parking) {
        const edge = seg.lanes * seg.laneWidth;
        line(sA, sB, edge, 0.12, WHITE);
        line(sA, sB, -edge, 0.12, WHITE);
        const start = seg.strip[0].s + BAY_START;
        const end = seg.strip[seg.strip.length - 1].s - BAY_START;
        const mid = (edge + half) * 0.5;
        for (let j = Math.max(0, Math.ceil((sA - start) / BAY_LENGTH)); start + j * BAY_LENGTH < sB && start + j * BAY_LENGTH <= end + 0.01; j++) {
          const s = start + j * BAY_LENGTH;
          if (s < sA) continue;
          for (let side = -1; side <= 1; side += 2) {
            at(s, mid * side, q);
            flatQuad(mark, q.x, q.y, q.z, ex, ez, 0.06, (half - edge) * 0.5, WHITE);
          }
        }
      }
    }
  }

  // ---- intersections -------------------------------------------------------------------------
  for (let i = 0; i < b.nodes.length; i++) {
    if (i % 2 === 1) yield;
    const n = b.nodes[i];
    const flatten = !!(n.mainSegment && n.mainSegment.flatten);
    const tint = near ? typeTint[n.mainSegment ? n.mainSegment.type : 'street'] || typeTint.street : typeFar[n.mainSegment ? n.mainSegment.type : 'street'] || typeFar.street;
    if (n.poly) {
      const poly = n.poly;
      const first = road.count;
      for (let k = 0; k < poly.length; k += 2) {
        const x = poly[k];
        const z = poly[k + 1];
        const y = flatten ? (near ? world.heightAt(x, z) + LIFT[0] : surfaceY(x, z, n.y, true)) : surfaceY(x, z, n.y, false);
        road.v(x - ox, y, z - oz, 0, 1, 0, x / 6, z / 6, tint);
      }
      const tris = triangulate(poly);
      for (let k = 0; k < tris.length; k++) road.tri(first + tris[k][0], first + tris[k][1], first + tris[k][2], 0, 1, 0);
    }
    const top = n.y + curb + (near ? 0 : LIFT[lod]);
    for (let k = 0; k < n.corners.length; k++) {
      const c = n.corners[k];
      if (!c.poly) continue;
      const cp = c.poly;
      const idx = [];
      for (let q = 0; q < 12; q += 2) idx.push(walk.v(cp[q] - ox, top, cp[q + 1] - oz, 0, 1, 0, cp[q] / 3, cp[q + 1] / 3, swCol));
      // bent strip: curb line 0-1-2, outer line 5-4-3
      walk.quad(idx[0], idx[1], idx[4], idx[5], 0, 1, 0);
      walk.quad(idx[1], idx[2], idx[3], idx[4], 0, 1, 0);
      if (near) {
        const cx = (cp[0] + cp[2] + cp[4] + cp[6] + cp[8] + cp[10]) / 6;
        const cz = (cp[1] + cp[3] + cp[5] + cp[7] + cp[9] + cp[11]) / 6;
        const face = (q0, q1, bottom, v0) => {
          const x0 = cp[q0 * 2];
          const z0 = cp[q0 * 2 + 1];
          const x1 = cp[q1 * 2];
          const z1 = cp[q1 * 2 + 1];
          const l = Math.hypot(x1 - x0, z1 - z0);
          if (l < 0.02) return;
          // outward = away from the centre of the corner polygon
          let fx = (z1 - z0) / l;
          let fz = -(x1 - x0) / l;
          if (fx * ((x0 + x1) * 0.5 - cx) + fz * ((z0 + z1) * 0.5 - cz) < 0) {
            fx = -fx;
            fz = -fz;
          }
          const a = walk.v(x0 - ox, top, z0 - oz, fx, 0, fz, 0, v0, swCol);
          const d = walk.v(x1 - ox, top, z1 - oz, fx, 0, fz, l / 3, v0, swCol);
          const e = walk.v(x1 - ox, bottom, z1 - oz, fx, 0, fz, l / 3, 0, swCol);
          const f = walk.v(x0 - ox, bottom, z0 - oz, fx, 0, fz, 0, 0, swCol);
          walk.quad(a, d, e, f, fx, 0, fz);
        };
        face(0, 1, n.y - 0.05, 0.05);
        face(1, 2, n.y - 0.05, 0.05);
        face(3, 4, n.y - 0.3, 0.15);
        face(4, 5, n.y - 0.3, 0.15);
      }
    }
    if (mark) {
      const y = n.y + LIFT[0] + MARK_LIFT;
      // zebra crossings
      for (let k = 0; k < n.crosswalks.length; k++) {
        const cw = n.crosswalks[k];
        const ax = (cw.x1 - cw.x0) / cw.length;
        const az = (cw.z1 - cw.z0) / cw.length;
        const count = Math.max(1, Math.floor((cw.length - 0.3) / 0.9));
        const start = (cw.length - (count - 1) * 0.9) * 0.5;
        for (let s = 0; s < count; s++) {
          const d = start + s * 0.9;
          flatQuad(mark, cw.x0 + ax * d - ox, y, cw.z0 + az * d - oz, cw.dx, cw.dz, cw.width * 0.5, 0.225, WHITE);
        }
      }
      // stop lines across the incoming lanes of every arm (left-hand traffic: the +r side)
      if (n.arms.length >= 3) {
        for (let k = 0; k < n.arms.length; k++) {
          const A = n.arms[k];
          const seg = A.segment;
          if (seg.type === 'dirt') continue;
          const w = seg.lanes * seg.laneWidth;
          const rl = Math.hypot(A.rx, A.rz) || 1;
          const rx = A.rx / rl;
          const rz = A.rz / rl;
          const cx = A.sx + A.tx * 0.6 + rx * (w * 0.5 + 0.1);
          const cz = A.sz + A.tz * 0.6 + rz * (w * 0.5 + 0.1);
          flatQuad(mark, cx - ox, A.sy + LIFT[0] + MARK_LIFT, cz - oz, A.tx, A.tz, 0.225, w * 0.5 - 0.15, WHITE);
        }
      }
    }
  }

  yield;
  const meshes = [];
  const add = (geo, material, name, shadow) => {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.position.set(ox, 0, oz);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.receiveShadow = shadow;
    meshes.push(mesh);
    return mesh;
  };
  let collision = null;
  if (near) {
    add(road.build(), matAsphalt, 'road', true);
    const walkGeo = walk.build();
    add(walkGeo, matSidewalk, 'sidewalk', true);
    add(mark.build(), matMarking, 'road_markings', true);
    if (walkGeo) collision = { vertices: walkGeo.attributes.position.array, indices: new Uint32Array(walkGeo.index.array) };
  } else {
    add(road.build(), matFar, 'road_far', lod === 1);
  }
  return { meshes, collision };
}

function dropMeshes(chunk, d) {
  for (let i = 0; i < d.meshes.length; i++) {
    chunk.group.remove(d.meshes[i]);
    d.meshes[i].geometry.dispose();
  }
  d.meshes.length = 0;
  d.collision = null;
}

export const roadmesh = registerSystem({
  name: 'roadmesh',
  order: 48,

  init() {
    const roads = G.roads;
    // which chunk draws what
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
      let any = !!n.poly;
      for (let k = 0; k < n.corners.length && !any; k++) if (n.corners[k].poly) any = true;
      if (any) bucket(chunkKeyOf(n.x, n.z)).nodes.push(n);
    }

    // materials (shared by every chunk, never disposed)
    const T = G.textures;
    const asphalt = T.get('asphalt');
    const sidewalk = T.get('sidewalk');
    if (asphalt && asphalt.image) averageColor(asphalt, colAsphalt);
    if (sidewalk && sidewalk.image) averageColor(sidewalk, colSidewalk);
    const dirt = T.get('dirt');
    if (dirt && dirt.image) averageColor(dirt, colDirt);
    matAsphalt = G.materials.get('asphalt', { vertexColors: true, polygonOffset: -4 });
    matSidewalk = G.materials.get('sidewalk');
    matMarking = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.7, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
    });
    matMarking.name = 'road_paint';
    matFar = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.92, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -10,
    });
    matFar.name = 'road_far';
    const far = [colAsphalt.r, colAsphalt.g, colAsphalt.b];
    for (const type in roads.types) {
      typeTint[type] = [1, 1, 1];
      typeFar[type] = far;
    }
    typeTint.rural = [1.12, 1.12, 1.1];
    typeFar.rural = [far[0] * 1.12, far[1] * 1.12, far[2] * 1.1];
    // dirt tracks reuse the asphalt texture, tinted to the colour of the dirt texture
    typeTint.dirt = [colDirt.r / Math.max(0.01, colAsphalt.r), colDirt.g / Math.max(0.01, colAsphalt.g), colDirt.b / Math.max(0.01, colAsphalt.b)];
    typeFar.dirt = [colDirt.r, colDirt.g, colDirt.b];

    G.chunks.registerProvider({
      name: 'roadmesh',
      order: 48,
      *setLOD(chunk, lod) {
        let d = chunk.data.roadmesh;
        if (!d) d = chunk.data.roadmesh = { meshes: [], collision: null, collider: null };
        const b = pieces.get(chunk.key);
        if (lod < 0 || !b) {
          dropMeshes(chunk, d);
          return;
        }
        yield;
        const built = yield* buildChunk(chunk, lod, b);
        dropMeshes(chunk, d);
        d.meshes = built.meshes;
        d.collision = built.collision;
        for (let i = 0; i < d.meshes.length; i++) chunk.group.add(d.meshes[i]);
      },
      setPhysics(chunk, active) {
        const d = chunk.data.roadmesh;
        if (!d) return;
        if (d.collider) {
          G.physics.remove(d.collider);
          d.collider = null;
        }
        if (!active || !d.collision) return;
        const RAPIER = G.physics.RAPIER;
        const desc = RAPIER.ColliderDesc.trimesh(d.collision.vertices, d.collision.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.9);
        d.collider = G.physics.addStatic(desc, { pos: { x: chunk.x0, y: 0, z: chunk.z0 }, groups: 'TERRAIN' });
      },
    });
  },

  /** piecesInChunk(cx, cz) → {edges: [{seg, k}], nodes: [node]} | null — what this chunk draws. */
  piecesInChunk(cx, cz) {
    return pieces.get(cx * 64 + cz) || null;
  },
});

export default roadmesh;
