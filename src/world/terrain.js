// MUGEN CITY — terrain of 無限島 (G.terrain): chunk meshes, the permanent far mesh and the Rapier
// heightfield colliders.
//
//   LOD 0   4 m lattice — exactly the lattice of G.world.heightAt and of the heightfield collider
//   LOD 1   16 m lattice
//   far     one permanent mesh of the whole archipelago on a 64 m lattice (the LOD 2 ring and
//           everything beyond); it discards its fragments in chunks that have a near mesh
//           (coverage mask), so near and far never overlap and the ground never has holes,
//           whatever the streaming state
//
// Geomorphing: every near vertex carries the height of the next coarser level at its position
// (LOD 0 → the 16 m lattice, LOD 1 → the far mesh); the vertex shader blends towards it as the
// vertex approaches the outer edge of its ring (measured from G.chunks.ring, the capsule the
// rings were computed from). Edges shared with a coarser neighbour therefore lie exactly on the
// coarser surface (no T-junction cracks, no popping walls); a short skirt (≥ the local LOD
// error) only covers transitional states while a neighbour is still being generated.
//
// Near meshes live in slot pools of BatchedMeshes (one draw call per pool page) with world-space
// vertices. Splat weights, macro tint and wetness come from surface.js per vertex;
// terrainmat.js turns them into the textured ground.
//
// Other providers that must sit on the *visible* ground of a coarse LOD (far road ribbons ...)
// use `G.terrain.lodHeight(x, z, lod)`.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import * as HF from './heightfield.js';
import * as S from './surface.js';
import { createTerrainMaterials } from './terrainmat.js';
import { releaseBatch } from '../core/geomem.js';

const CHUNK = CONFIG.CHUNK;
const HALF = CONFIG.WORLD_HALF;
const SIDE = CONFIG.CHUNKS_PER_SIDE;
/** lattice spacing per LOD (metres); LOD 2 = the far mesh */
const LOD_STEP = [4, 16, 64];
const TILE_VERTS = HF.TILE_VERTS;
/** far mesh extent (chunk aligned, covers every island) */
const FAR = { x0: -HALF, z0: -HALF, x1: HALF, z1: HALF, step: 64 };
const FNX = (FAR.x1 - FAR.x0) / FAR.step + 1;
const FNZ = (FAR.z1 - FAR.z0) / FAR.step + 1;
/** far quads with all corners below this are not drawn (the ocean hides them) */
const FAR_DEEP = -88;
/** far mesh tile size in lattice quads (8 × 64 m = 512 m): the frustum culling unit */
const FAR_TILE = 8;

const _sp = new Float32Array(16);
let mats = null;
let root = null;
let farMesh = null;
let farJob = null;
let macroTex = null;
/** far lattice heights (sunk) */
let farH = null;
/** per chunk: max far sink inside the chunk (skirt depth) */
const _cr = { x: 0, z: 0, ax: 0, az: 0 };
let pool0 = null;
let pool1 = null;
const stats = { builds: 0, farBuilds: 0, farMs: 0, farTris: 0 };
let fillTick = 0;

// ------------------------------------------------------------------------------------------------
// slot pools (BatchedMesh pages)
// ------------------------------------------------------------------------------------------------

class SlotPool {
  constructor(name, verts, indices, perPage, material) {
    this.name = name;
    this.verts = verts;
    this.indices = indices;
    this.perPage = perPage;
    this.material = material;
    this.pages = [];
    this.free = [];
    this.used = 0;
  }

  alloc(geo) {
    // reuse a free slot of the fullest page so that lightly used pages drain and get dropped
    let best = -1;
    for (let i = 0; i < this.free.length; i++) if (best < 0 || this.free[i].page.live > this.free[best].page.live) best = i;
    let slot = null;
    if (best >= 0) {
      slot = this.free[best];
      this.free[best] = this.free[this.free.length - 1];
      this.free.length--;
    }
    if (slot) {
      slot.page.mesh.setGeometryAt(slot.geo, geo);
      slot.page.mesh.setVisibleAt(slot.inst, true);
    } else {
      let page = null;
      for (let i = 0; i < this.pages.length; i++) if (this.pages[i].count < this.perPage) page = this.pages[i];
      if (!page) {
        const mesh = new THREE.BatchedMesh(this.perPage, this.perPage * this.verts, this.perPage * this.indices, this.material);
        mesh.name = 'terrain:' + this.name + ':' + this.pages.length;
        mesh.frustumCulled = false;
        mesh.perObjectFrustumCulled = true;
        mesh.sortObjects = false;
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        root.add(mesh);
        page = { mesh, count: 0, live: 0 };
        this.pages.push(page);
      }
      const gid = page.mesh.addGeometry(geo, this.verts, this.indices);
      const inst = page.mesh.addInstance(gid);
      page.count++;
      slot = { page, geo: gid, inst };
    }
    slot.page.live++;
    this.used++;
    return slot;
  }

  write(slot, geo) {
    slot.page.mesh.setGeometryAt(slot.geo, geo);
  }

  release(slot) {
    const page = slot.page;
    page.mesh.setVisibleAt(slot.inst, false);
    this.free.push(slot);
    this.used--;
    page.live--;
    // bounded memory: a page whose slots are all free again is dropped (the last one is kept)
    if (page.live <= 0 && this.pages.length > 1) {
      const at = this.pages.indexOf(page);
      if (at >= 0) this.pages.splice(at, 1);
      let w = 0;
      for (let i = 0; i < this.free.length; i++) if (this.free[i].page !== page) this.free[w++] = this.free[i];
      this.free.length = w;
      if (page.mesh.parent) page.mesh.parent.remove(page.mesh);
      page.mesh.dispose();
    }
  }

  dispose() {
    for (const p of this.pages) {
      if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
      p.mesh.dispose();
    }
    this.pages.length = 0;
    this.free.length = 0;
    this.used = 0;
  }
}

// ------------------------------------------------------------------------------------------------
// geometry
// ------------------------------------------------------------------------------------------------

function vertexCount(lod) {
  const n = CHUNK / LOD_STEP[lod];
  return (n + 1) * (n + 1) + 4 * n;
}
function indexCount(lod) {
  const n = CHUNK / LOD_STEP[lod];
  return n * n * 6 + 4 * n * 12;
}

/** writes splat weights / tint / wetness of a vertex into the attribute arrays */
function writeSplat(v, x, z, h, ny, sa, sb, sc, tw) {
  S.splatAt(x, z, h, ny, _sp);
  const o = v * 4;
  sa[o] = _sp[0] * 255;
  sa[o + 1] = _sp[1] * 255;
  sa[o + 2] = _sp[2] * 255;
  sa[o + 3] = _sp[3] * 255;
  sb[o] = _sp[4] * 255;
  sb[o + 1] = _sp[5] * 255;
  sb[o + 2] = _sp[6] * 255;
  sb[o + 3] = _sp[7] * 255;
  sc[o] = _sp[8] * 255;
  sc[o + 1] = _sp[9] * 255;
  sc[o + 2] = _sp[10] * 255;
  sc[o + 3] = _sp[11] * 255;
  tw[o] = Math.min(255, _sp[12] * 127.5);
  tw[o + 1] = Math.min(255, _sp[13] * 127.5);
  tw[o + 2] = Math.min(255, _sp[14] * 127.5);
  tw[o + 3] = _sp[15] * 255;
}

function makeGeometry(pos, nor, sa, sb, sc, tw, index, box, morph) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('morph', new THREE.BufferAttribute(morph || new Float32Array((pos.length / 3) * 2), 2));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
  geo.setAttribute('splatA', new THREE.BufferAttribute(sa, 4, true));
  geo.setAttribute('splatB', new THREE.BufferAttribute(sb, 4, true));
  geo.setAttribute('splatC', new THREE.BufferAttribute(sc, 4, true));
  geo.setAttribute('tintW', new THREE.BufferAttribute(tw, 4, true));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.boundingBox = box;
  return geo;
}

/** generator → BufferGeometry (world-space vertices) of a chunk at LOD 0 / 1 */
function* buildChunkGeometry(chunk, lod) {
  const x0 = chunk.x0;
  const z0 = chunk.z0;
  const step = LOD_STEP[lod];
  const n = CHUNK / step;
  const nv = n + 1;
  const np = nv + 2;
  let tile = null;
  if (lod === 0) {
    tile = yield* HF.tileJob(chunk.cx, chunk.cz);
    yield;
  }
  const stride = step / HF.STEP;
  // padded height grid (one extra ring for normals)
  const H = new Float32Array(np * np);
  for (let j = 0; j < np; j++) {
    const iz = j - 1;
    const z = z0 + iz * step;
    for (let i = 0; i < np; i++) {
      const ix = i - 1;
      if (tile && ix >= 0 && ix <= n && iz >= 0 && iz <= n) H[j * np + i] = tile[iz * stride * TILE_VERTS + ix * stride];
      else H[j * np + i] = HF.finalHeight(x0 + ix * step, z);
    }
    if (lod === 0 && (j & 31) === 31) yield;
  }

  const border = 4 * n;
  const total = nv * nv + border;
  const pos = new Float32Array(total * 3);
  const nor = new Int8Array(total * 3);
  const sa = new Uint8Array(total * 4);
  const sb = new Uint8Array(total * 4);
  const sc = new Uint8Array(total * 4);
  const tw = new Uint8Array(total * 4);
  // geomorph: (coarser-level height − height, lod)
  const mo = new Float32Array(total * 2);
  const inv2 = 1 / (2 * step);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let iz = 0; iz < nv; iz++) {
    const z = z0 + iz * step;
    for (let ix = 0; ix < nv; ix++) {
      const x = x0 + ix * step;
      const p = (iz + 1) * np + ix + 1;
      const h = H[p];
      const v = iz * nv + ix;
      pos[v * 3] = x;
      pos[v * 3 + 1] = h;
      pos[v * 3 + 2] = z;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      const nx = (H[p - 1] - H[p + 1]) * inv2;
      const nz = (H[p - np] - H[p + np]) * inv2;
      const nl = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      nor[v * 3] = Math.round(nx * nl * 127);
      nor[v * 3 + 1] = Math.round(nl * 127);
      nor[v * 3 + 2] = Math.round(nz * nl * 127);
      writeSplat(v, x, z, h, nl, sa, sb, sc, tw);
      mo[v * 2] = coarseHeight(lod, tile, ix, iz, x, z) - h;
      mo[v * 2 + 1] = lod;
    }
    if (lod === 0 && (iz & 7) === 7) yield;
  }

  const index = new Uint16Array(indexCount(lod));
  let k = 0;
  const deep = minY < FAR_DEEP;
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iz * nv + ix;
      const b = a + nv;
      // deep sea bed: dropped exactly like the far mesh drops it (no bed / bed seams in the ocean)
      if (deep && pos[a * 3 + 1] < FAR_DEEP && pos[a * 3 + 4] < FAR_DEEP && pos[b * 3 + 1] < FAR_DEEP && pos[b * 3 + 4] < FAR_DEEP) continue;
      // split along the (x1, z0) – (x0, z1) diagonal, like G.world.heightAt and Rapier
      index[k++] = a;
      index[k++] = b;
      index[k++] = a + 1;
      index[k++] = a + 1;
      index[k++] = b;
      index[k++] = b + 1;
    }
  }
  // skirt: each border vertex duplicated below by more than the local LOD error (only seen
  // while a neighbour is still at another level)
  let err = 0;
  for (let i = 0; i < nv * nv; i++) {
    const e = Math.abs(mo[i * 2]);
    if (e > err) err = e;
  }
  const depth = (lod === 0 ? 1.5 : 3) + Math.min(60, err * 1.25);
  const ring = [];
  for (let i = 0; i < n; i++) ring.push(i);
  for (let i = 0; i < n; i++) ring.push(i * nv + n);
  for (let i = 0; i < n; i++) ring.push(n * nv + n - i);
  for (let i = 0; i < n; i++) ring.push((n - i) * nv);
  const base = nv * nv;
  for (let i = 0; i < border; i++) {
    const s = ring[i];
    const d = base + i;
    pos[d * 3] = pos[s * 3];
    pos[d * 3 + 1] = pos[s * 3 + 1] - depth;
    pos[d * 3 + 2] = pos[s * 3 + 2];
    for (let c = 0; c < 3; c++) nor[d * 3 + c] = nor[s * 3 + c];
    mo[d * 2] = mo[s * 2];
    mo[d * 2 + 1] = lod;
    for (let c = 0; c < 4; c++) {
      sa[d * 4 + c] = sa[s * 4 + c];
      sb[d * 4 + c] = sb[s * 4 + c];
      sc[d * 4 + c] = sc[s * 4 + c];
      tw[d * 4 + c] = tw[s * 4 + c];
    }
  }
  for (let i = 0; i < border; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % border];
    const c = base + i;
    const d = base + ((i + 1) % border);
    if (deep && pos[a * 3 + 1] < FAR_DEEP && pos[b * 3 + 1] < FAR_DEEP) continue;
    // both windings: visible from either side
    index[k++] = a; index[k++] = b; index[k++] = c;
    index[k++] = b; index[k++] = d; index[k++] = c;
    index[k++] = a; index[k++] = c; index[k++] = b;
    index[k++] = b; index[k++] = c; index[k++] = d;
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, minY - depth, z0), new THREE.Vector3(x0 + CHUNK, maxY, z0 + CHUNK));
  return makeGeometry(pos, nor, sa, sb, sc, tw, k < index.length ? index.subarray(0, k) : index, box, mo);
}

/** height of the next coarser level at a lattice vertex (same diagonal split as the meshes) */
function coarseHeight(lod, tile, ix, iz, x, z) {
  if (lod !== 0 || !tile) return farHeight(x, z);
  // LOD 0 vertex (4 m index ix, iz) inside a 16 m LOD 1 cell
  let cx = ix >> 2;
  let cz = iz >> 2;
  if (cx > 15) cx = 15;
  if (cz > 15) cz = 15;
  const fx = (ix - cx * 4) / 4;
  const fz = (iz - cz * 4) / 4;
  const o = cz * 4 * TILE_VERTS + cx * 4;
  const h10 = tile[o + 4];
  const h01 = tile[o + 4 * TILE_VERTS];
  if (fx + fz <= 1) {
    const h00 = tile[o];
    return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
  }
  const h11 = tile[o + 4 * TILE_VERTS + 4];
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
}

// ------------------------------------------------------------------------------------------------
// far mesh
// ------------------------------------------------------------------------------------------------

function* buildFar() {
  const t0 = performance.now();
  let tAcc = 0;
  let tMark = t0;
  const step = FAR.step;
  // 1. true heights on a 32 m grid (every second sample is a far vertex)
  const fnx = (FNX - 1) * 2 + 1;
  const fnz = (FNZ - 1) * 2 + 1;
  const F = new Float32Array(fnx * fnz);
  const half = step / 2;
  for (let j = 0; j < fnz; j++) {
    const z = FAR.z0 + j * half;
    for (let i = 0; i < fnx; i++) {
      const x = FAR.x0 + i * half;
      F[j * fnx + i] = HF.coastRaw(x, z) < -1650 ? -95 : HF.finalHeight(x, z);
    }
    if ((j & 7) === 7) {
      tAcc += performance.now() - tMark;
      yield;
      tMark = performance.now();
    }
  }
  // 2. interpolation error per 64 m cell (far above true → sink)
  const cell = new Float32Array((FNX - 1) * (FNZ - 1));
  const at = (i, j) => F[j * fnx + i];
  for (let j = 0; j < FNZ - 1; j++) {
    for (let i = 0; i < FNX - 1; i++) {
      const a = at(2 * i, 2 * j);
      const b = at(2 * i + 2, 2 * j);
      const c = at(2 * i, 2 * j + 2);
      const d = at(2 * i + 2, 2 * j + 2);
      let e = 0;
      e = Math.max(e, (a + b) * 0.5 - at(2 * i + 1, 2 * j));
      e = Math.max(e, (a + c) * 0.5 - at(2 * i, 2 * j + 1));
      e = Math.max(e, (b + c) * 0.5 - at(2 * i + 1, 2 * j + 1));
      e = Math.max(e, (b + d) * 0.5 - at(2 * i + 2, 2 * j + 1));
      e = Math.max(e, (c + d) * 0.5 - at(2 * i + 1, 2 * j + 2));
      const relief = Math.max(a, b, c, d) - Math.min(a, b, c, d);
      cell[j * (FNX - 1) + i] = e * 1.2 + 0.6 + relief * 0.03;
    }
  }
  yield;
  // 3. far vertices (sunk), normals, splat
  const nH = new Float32Array(FNX * FNZ);
  for (let j = 0; j < FNZ; j++) {
    for (let i = 0; i < FNX; i++) {
      let s = 0;
      for (let dj = -1; dj <= 0; dj++) {
        for (let di = -1; di <= 0; di++) {
          const ci = i + di;
          const cj = j + dj;
          if (ci < 0 || cj < 0 || ci >= FNX - 1 || cj >= FNZ - 1) continue;
          const v = cell[cj * (FNX - 1) + ci];
          if (v > s) s = v;
        }
      }
      // the far mesh lies on the true heights at its nodes (near meshes geomorph onto it)
      nH[j * FNX + i] = at(2 * i, 2 * j) + 0 * s;
    }
  }
  const total = FNX * FNZ;
  const pos = new Float32Array(total * 3);
  const nor = new Int8Array(total * 3);
  const sa = new Uint8Array(total * 4);
  const sb = new Uint8Array(total * 4);
  const sc = new Uint8Array(total * 4);
  const tw = new Uint8Array(total * 4);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let j = 0; j < FNZ; j++) {
    const z = FAR.z0 + j * step;
    for (let i = 0; i < FNX; i++) {
      const x = FAR.x0 + i * step;
      const v = j * FNX + i;
      const h = nH[v];
      pos[v * 3] = x;
      pos[v * 3 + 1] = h;
      pos[v * 3 + 2] = z;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      // normal from the true 32 m samples (smoother shading than the sunk lattice)
      const ia = Math.max(0, 2 * i - 1);
      const ib = Math.min(fnx - 1, 2 * i + 1);
      const ja = Math.max(0, 2 * j - 1);
      const jb = Math.min(fnz - 1, 2 * j + 1);
      const nx = (at(ia, 2 * j) - at(ib, 2 * j)) / ((ib - ia) * half);
      const nz = (at(2 * i, ja) - at(2 * i, jb)) / ((jb - ja) * half);
      const nl = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      nor[v * 3] = Math.round(nx * nl * 127);
      nor[v * 3 + 1] = Math.round(nl * 127);
      nor[v * 3 + 2] = Math.round(nz * nl * 127);
      if (h > FAR_DEEP - 20) writeSplat(v, x, z, at(2 * i, 2 * j), nl, sa, sb, sc, tw);
      else {
        sb[v * 4 + 2] = 255; // sand
        tw[v * 4] = tw[v * 4 + 1] = tw[v * 4 + 2] = 128;
      }
    }
    if ((j & 7) === 7) {
      tAcc += performance.now() - tMark;
      yield;
      tMark = performance.now();
    }
  }
  // 4. triangles (deep quads skipped)
  let quads = 0;
  for (let j = 0; j < FNZ - 1; j++) {
    for (let i = 0; i < FNX - 1; i++) {
      const a = j * FNX + i;
      if (nH[a] < FAR_DEEP && nH[a + 1] < FAR_DEEP && nH[a + FNX] < FAR_DEEP && nH[a + FNX + 1] < FAR_DEEP) continue;
      quads++;
    }
  }
  // 5. tiles of FAR_TILE × FAR_TILE quads in one BatchedMesh: one draw call, culled per tile
  //    (the whole-island mesh was drawn in full every frame; a portrait phone camera sees ~1/10)
  const T = FAR_TILE;
  const tilesX = Math.ceil((FNX - 1) / T);
  const tilesZ = Math.ceil((FNZ - 1) / T);
  const tiles = [];
  let tv = 0;
  let ti = 0;
  for (let tz = 0; tz < tilesZ; tz++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const i0 = tx * T;
      const j0 = tz * T;
      const i1 = Math.min(i0 + T, FNX - 1);
      const j1 = Math.min(j0 + T, FNZ - 1);
      let n = 0;
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const a = j * FNX + i;
          if (nH[a] < FAR_DEEP && nH[a + 1] < FAR_DEEP && nH[a + FNX] < FAR_DEEP && nH[a + FNX + 1] < FAR_DEEP) continue;
          n++;
        }
      }
      if (!n) continue;
      const nv = (i1 - i0 + 1) * (j1 - j0 + 1);
      tiles.push({ i0, j0, i1, j1, quads: n, verts: nv });
      tv += nv;
      ti += n * 6;
    }
  }
  yield;
  const batch = new THREE.BatchedMesh(Math.max(1, tiles.length), Math.max(3, tv), Math.max(3, ti), mats.far);
  batch.name = 'terrain:far';
  batch.frustumCulled = false;
  batch.perObjectFrustumCulled = true;
  batch.sortObjects = false;
  batch.matrixAutoUpdate = false;
  batch.receiveShadow = false;
  batch.castShadow = false;
  let k = 0;
  for (const t of tiles) {
    const w = t.i1 - t.i0 + 1;
    const tp = new Float32Array(t.verts * 3);
    const tn = new Int8Array(t.verts * 3);
    const ta = new Uint8Array(t.verts * 4);
    const tb = new Uint8Array(t.verts * 4);
    const tc = new Uint8Array(t.verts * 4);
    const tt = new Uint8Array(t.verts * 4);
    let y0 = Infinity;
    let y1 = -Infinity;
    let v = 0;
    for (let j = t.j0; j <= t.j1; j++) {
      for (let i = t.i0; i <= t.i1; i++, v++) {
        const g = j * FNX + i;
        tp[v * 3] = pos[g * 3];
        tp[v * 3 + 1] = pos[g * 3 + 1];
        tp[v * 3 + 2] = pos[g * 3 + 2];
        const y = pos[g * 3 + 1];
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        tn[v * 3] = nor[g * 3];
        tn[v * 3 + 1] = nor[g * 3 + 1];
        tn[v * 3 + 2] = nor[g * 3 + 2];
        for (let c = 0; c < 4; c++) {
          ta[v * 4 + c] = sa[g * 4 + c];
          tb[v * 4 + c] = sb[g * 4 + c];
          tc[v * 4 + c] = sc[g * 4 + c];
          tt[v * 4 + c] = tw[g * 4 + c];
        }
      }
    }
    const index = new (t.verts > 65535 ? Uint32Array : Uint16Array)(t.quads * 6);
    let q = 0;
    for (let j = t.j0; j < t.j1; j++) {
      for (let i = t.i0; i < t.i1; i++) {
        const a = j * FNX + i;
        if (nH[a] < FAR_DEEP && nH[a + 1] < FAR_DEEP && nH[a + FNX] < FAR_DEEP && nH[a + FNX + 1] < FAR_DEEP) continue;
        const la = (j - t.j0) * w + (i - t.i0);
        const lb = la + w;
        index[q++] = la;
        index[q++] = lb;
        index[q++] = la + 1;
        index[q++] = la + 1;
        index[q++] = lb;
        index[q++] = lb + 1;
      }
    }
    const box = new THREE.Box3(
      new THREE.Vector3(FAR.x0 + t.i0 * step, y0, FAR.z0 + t.j0 * step),
      new THREE.Vector3(FAR.x0 + t.i1 * step, y1, FAR.z0 + t.j1 * step)
    );
    const geo = makeGeometry(tp, tn, ta, tb, tc, tt, index, box);
    batch.addInstance(batch.addGeometry(geo));
    geo.dispose();
    if ((++k & 31) === 0) {
      tAcc += performance.now() - tMark;
      yield;
      tMark = performance.now();
    }
  }
  if (farMesh) {
    if (farMesh.parent) farMesh.parent.remove(farMesh);
    farMesh.dispose();
  }
  // complete and never edited (a rebuild makes a new batch): the CPU copy goes after the upload
  releaseBatch(batch);
  farMesh = batch;
  root.add(farMesh);
  farH = nH;
  tAcc += performance.now() - tMark;
  stats.farBuilds++;
  stats.farMs = Math.round(tAcc);
  stats.farTris = quads * 2;
}

function farHeight(x, z) {
  if (!farH) return HF.heightAt(x, z);
  const gx = (x - FAR.x0) / FAR.step;
  const gz = (z - FAR.z0) / FAR.step;
  if (gx < 0 || gz < 0 || gx >= FNX - 1 || gz >= FNZ - 1) return HF.baseHeight(x, z);
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const a = iz * FNX + ix;
  const hx1 = farH[a + 1];
  const hz1 = farH[a + FNX];
  if (fx + fz <= 1) {
    const h00 = farH[a];
    return h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
  }
  const h11 = farH[a + FNX + 1];
  return h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
}

/**
 * generator → DataTexture: whole-world macro texture from the 8 m height grid (RG normal xz,
 * B cavity, A 255). size 2048 (8 m / texel) or 1024 (16 m).
 */
function* buildMacro(size) {
  const H = HF.state.H;
  const GN = HF.GN;
  const st = (GN - 1) / size; // grid nodes per texel (1 or 2)
  const data = new Uint8Array(size * size * 4);
  const inv = 1 / (2 * st * HF.GS);
  const r = 3 * st;
  const hAt = (i, j) => H[(j < 0 ? 0 : j >= GN ? GN - 1 : j) * GN + (i < 0 ? 0 : i >= GN ? GN - 1 : i)];
  for (let j = 0; j < size; j++) {
    const gj = j * st;
    for (let i = 0; i < size; i++) {
      const gi = i * st;
      const o = (j * size + i) * 4;
      const h = hAt(gi, gj);
      const nx = (hAt(gi - st, gj) - hAt(gi + st, gj)) * inv;
      const nz = (hAt(gi, gj - st) - hAt(gi, gj + st)) * inv;
      const nl = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      data[o] = Math.round((nx * nl * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((nz * nl * 0.5 + 0.5) * 255);
      // cavity: mean of 8 neighbours ~24 m away minus the height (valley > 0)
      const m = (hAt(gi - r, gj) + hAt(gi + r, gj) + hAt(gi, gj - r) + hAt(gi, gj + r) +
        hAt(gi - r, gj - r) + hAt(gi + r, gj - r) + hAt(gi - r, gj + r) + hAt(gi + r, gj + r)) * 0.125;
      let c = h < -2 ? 0 : (h - m) * 0.045;
      if (c > 0.5) c = 0.5;
      else if (c < -0.5) c = -0.5;
      data[o + 2] = Math.round((0.5 + c) * 255);
      data[o + 3] = 255;
    }
    if ((j & 31) === 31) yield;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  // nothing reads the pixels again: the copy (4 MB at 1024², 16 MB at 2048²) goes with the upload
  if (G.geomem && G.geomem.releaseTexture) G.geomem.releaseTexture(tex);
  tex.needsUpdate = true;
  return tex;
}

function startFarJob() {
  if (farJob && !farJob.done) farJob.cancel();
  farJob = G.jobs.add(buildFar(), { priority: 80, key: 'terrain:far' });
}

// ------------------------------------------------------------------------------------------------
// chunk provider
// ------------------------------------------------------------------------------------------------

function chunkData(chunk) {
  let d = chunk.data.terrain;
  if (!d) d = chunk.data.terrain = { slot: null, pool: null, lod: -1, collider: null, version: -1 };
  return d;
}

function releaseSlot(chunk, d) {
  if (d.slot) {
    d.pool.release(d.slot);
    d.slot = null;
    d.pool = null;
  }
  mats.setMask(chunk.cx, chunk.cz, false);
}

const provider = {
  name: 'terrain',
  order: 46,
  *setLOD(chunk, lod) {
    const d = chunkData(chunk);
    if (lod < 0 || lod > 1 || HF.isDeepChunk(chunk.cx, chunk.cz)) {
      releaseSlot(chunk, d);
      d.lod = lod;
      return;
    }
    const geo = yield* buildChunkGeometry(chunk, lod);
    if (geo.index.count === 0) {
      // nothing but deep sea bed: the ocean covers it (and the far mesh skips it too)
      geo.dispose();
      releaseSlot(chunk, d);
      d.lod = lod;
      d.version = HF.state.version;
      return;
    }
    const pool = lod === 0 ? pool0 : pool1;
    if (d.slot && d.pool === pool) pool.write(d.slot, geo);
    else {
      const slot = pool.alloc(geo);
      releaseSlot(chunk, d);
      d.slot = slot;
      d.pool = pool;
    }
    mats.setMask(chunk.cx, chunk.cz, true);
    d.lod = lod;
    d.version = HF.state.version;
    stats.builds++;
    // the pool copied the data; this geometry never reached the GPU
    geo.dispose();
  },
  setPhysics(chunk, active) {
    const d = chunkData(chunk);
    if (d.collider) {
      G.physics.remove(d.collider);
      d.collider = null;
    }
    if (!active) return;
    const RAPIER = G.physics.RAPIER;
    const tile = HF.getTile(chunk.cx, chunk.cz);
    const nv = TILE_VERTS;
    // Rapier: column-major matrix, rows along z, columns along x
    const heights = new Float32Array(nv * nv);
    for (let ix = 0; ix < nv; ix++) for (let iz = 0; iz < nv; iz++) heights[ix * nv + iz] = tile[iz * nv + ix];
    const desc = RAPIER.ColliderDesc.heightfield(nv - 1, nv - 1, heights, { x: CHUNK, y: 1, z: CHUNK }).setFriction(0.9);
    d.collider = G.physics.addStatic(desc, { pos: { x: chunk.centerX, y: 0, z: chunk.centerZ }, groups: 'TERRAIN' });
  },
};

function qualityTier() {
  const lvl = G.quality ? G.quality.level : 'high';
  return lvl === 'low' ? 0 : lvl === 'medium' ? 1 : 2;
}

function nextTask() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const terrain = registerSystem({
  name: 'terrain',
  order: 46,

  /** lattice spacing of the terrain per LOD (metres; LOD 2 = the far mesh) */
  lodStep: LOD_STEP,
  /** far mesh extent {x0, z0, x1, z1, step} */
  farExtent: FAR,

  async init() {
    const tier = qualityTier();
    const size = tier === 0 ? 256 : 512;
    mats = createTerrainMaterials({ tier, size });
    this.material = mats.near;
    this.materialFar = mats.far;
    this.morphUniforms = mats.morphUniforms;
    this._maskTex = mats.mask;
    root = new THREE.Group();
    root.name = 'terrain';
    root.matrixAutoUpdate = false;
    G.scene.add(root);
    this.root = root;
    pool0 = new SlotPool('lod0', vertexCount(0), indexCount(0), 12, mats.near);
    pool1 = new SlotPool('lod1', vertexCount(1), indexCount(1), 64, mats.near);
    mats.fill();
    // the far mesh and the macro texture are built while loading (≈ 0.2–0.4 s), sliced so the
    // loading screen stays alive
    const it = buildFar();
    let t = performance.now();
    for (let n = 0; n < 1e6; n++) {
      if (it.next().done) break;
      if (performance.now() - t > 40) {
        await nextTask();
        t = performance.now();
      }
    }
    const t0 = performance.now();
    const mit = buildMacro(mats.macroSize || (tier === 0 ? 1024 : 2048));
    for (let n = 0; n < 1e6; n++) {
      const r = mit.next();
      if (r.done) {
        macroTex = r.value;
        break;
      }
      if (performance.now() - t > 40) {
        await nextTask();
        t = performance.now();
      }
    }
    stats.macroMs = Math.round(performance.now() - t0);
    mats.setMacro(macroTex);
    G.chunks.registerProvider(provider);
    G.events.on('world:heights', () => {
      // heights changed (road / lot flattener): rebuild the far mesh and every loaded chunk
      startFarJob();
      G.chunks.registerProvider(provider);
    });
  },

  update() {
    // ground textures that were not ready at init are copied in as they arrive (whenReady)
    if (mats && mats.filledCount < S.LAYERS.length && (++fillTick & 127) === 0) mats.fill();
    // geomorph rings follow the capsule the chunk LODs were computed from
    const C = G.chunks;
    const r = C && C.ring;
    if (r && mats) {
      _cr.x = r.x;
      _cr.z = r.z;
      _cr.ax = r.ax;
      _cr.az = r.az;
      const rad = C.radii || {};
      const r0 = rad.lod0 || CONFIG.LOD0_RADIUS;
      const r1 = rad.lod1 || CONFIG.LOD1_RADIUS;
      mats.setMorph(_cr, Math.max(r0 - 80, r0 * 0.6, (rad.physics || 0) + 20), r0, r1 * 0.72, r1);
    }
  },

  /**
   * lodHeight(x, z, lod) → height of the terrain of a LOD at a point: LOD 0 is
   * G.world.heightAt; LOD 1 interpolates the 16 m lattice like the mesh; LOD 2 (and beyond) is
   * the far mesh (64 m). Lets far-LOD geometry of other providers hug the coarse ground. (Near
   * the outer edge of a ring the rendered mesh geomorphs towards the next level.)
   */
  lodHeight(x, z, lod) {
    if (!(lod > 0)) return HF.heightAt(x, z);
    if (lod >= 2) return farHeight(x, z);
    const step = LOD_STEP[1];
    const gx = (x + HALF) / step;
    const gz = (z + HALF) / step;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const wx = ix * step - HALF;
    const wz = iz * step - HALF;
    const hx1 = HF.finalHeight(wx + step, wz);
    const hz1 = HF.finalHeight(wx, wz + step);
    if (fx + fz <= 1) {
      const h00 = HF.finalHeight(wx, wz);
      return h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
    }
    const h11 = HF.finalHeight(wx + step, wz + step);
    return h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
  },

  /** lattice step (m) of each LOD's mesh: 4 / 16 / 64; every cell is split along its (x1, z0)–(x0, z1) diagonal */
  latticeStep: LOD_STEP,

  /**
   * morphShader(shader) — injects the terrain geomorph into another material's vertex shader
   * (call from onBeforeCompile). The geometry needs a `morph` vec2 attribute: (height of the next
   * coarser LOD − height of its own LOD at the vertex, own LOD 0 | 1); (0, 0) = no morph. Draped
   * geometry built on a LOD's lattice then follows the terrain exactly while it geomorphs.
   */
  /**
   * setRoads(texture, roadColor, walkColor, dmax, walkTexture?, walkRange?) — road distance field
   * painted by the ground shader (roadmesh): one RG texture, or two R textures of their own sizes
   * (carriageway distance; sidewalk as the difference to it, see terrainmat.js). nearShrink: see
   * terrainmat.js setRoads.
   */
  setRoads(tex, road, walk, dmax, walkTex, walkRange, nearShrink) {
    if (mats) mats.setRoads(tex, road, walk, dmax, walkTex, walkRange, nearShrink);
  },

  morphShader(shader) {
    if (!mats || !shader || shader.vertexShader.indexOf('uMtRingPos') >= 0) return;
    shader.uniforms.uMtRingPos = mats.morphUniforms.uMtRingPos;
    shader.uniforms.uMtRingR = mats.morphUniforms.uMtRingR;
    shader.vertexShader = 'attribute vec2 morph;\nuniform vec4 uMtRingPos;\nuniform vec4 uMtRingR;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n{\n  vec2 mtP = position.xz - uMtRingPos.xy;\n  vec2 mtA = uMtRingPos.zw;\n' +
        '  float mtT = clamp(dot(mtP, mtA) / max(dot(mtA, mtA), 1e-3), 0.0, 1.0);\n' +
        '  vec2 mtR = morph.y < 0.5 ? uMtRingR.xy : uMtRingR.zw;\n' +
        '  transformed.y += morph.x * smoothstep(mtR.x, mtR.y, length(mtP - mtA * mtT));\n}'
    );
  },

  /** stats() → {pages, lod0, lod1, farTris, builds, farBuilds, farMs, layers} */
  stats() {
    return {
      pages: (pool0 ? pool0.pages.length : 0) + (pool1 ? pool1.pages.length : 0),
      lod0: pool0 ? pool0.used : 0,
      lod1: pool1 ? pool1.used : 0,
      farTris: stats.farTris || 0,
      builds: stats.builds,
      farBuilds: stats.farBuilds,
      farMs: stats.farMs,
      macroMs: stats.macroMs || 0,
      layers: mats ? mats.filledCount : 0,
    };
  },

  dispose() {
    try {
      if (G.chunks && G.chunks.unregisterProvider) G.chunks.unregisterProvider('terrain');
      if (farJob && !farJob.done) farJob.cancel();
      if (pool0) pool0.dispose();
      if (pool1) pool1.dispose();
      if (farMesh) {
        farMesh.dispose();
        if (farMesh.parent) farMesh.parent.remove(farMesh);
        farMesh = null;
      }
      if (root && root.parent) root.parent.remove(root);
      if (macroTex) macroTex.dispose();
      macroTex = null;
      if (mats) mats.dispose();
    } catch (err) {
      reportError(err, 'terrain', 'dispose');
    }
  },
});

export default terrain;
