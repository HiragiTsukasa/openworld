// MUGEN CITY — variable-size BatchedMesh pool (one draw call per material for every chunk).
//
// Chunk providers add one geometry per chunk and material. BatchedMesh only appends at the end
// of its buffers, so when the tail runs out the pool first compacts (BatchedMesh.optimize: moves
// the live ranges down, partial re-upload) and only grows (setGeometrySize: a new buffer and a
// full re-upload, a hitch) when the live data would fill more than COMPACT_FILL of it. Start
// sizes come from the owner (measured steady state per quality, roadmesh.js) so that a session
// rarely grows at all; memory stays bounded by what is loaded. All geometries must share one
// attribute set (see rm_geo.MeshBuf: normals arrive as normalized Int8, colours / morph as half
// floats — BatchedMesh clones the array types but not the half-float flag, which is restored here).

import * as THREE from 'three';

/** compaction is preferred while the live data fills at most this share of the buffers */
const COMPACT_FILL = 0.88;
/** growth factor when compaction cannot make enough room */
const GROW = 1.25;
/** a grown pool shrinks when the live data fills less than this share ... */
const SHRINK_FILL = 0.4;
/** ... to this multiple of the live data (never below its start size) */
const SHRINK_ROOM = 1.6;
/** a pool keeps its grown size at least this long (ms) */
const SHRINK_DELAY_MS = 45000;

export class VarBatch {
  /**
   * @param {string} name
   * @param {THREE.Material} material
   * @param {THREE.Object3D} parent
   * @param {{verts?: number, indices?: number, instances?: number, castShadow?: boolean, receiveShadow?: boolean, renderOrder?: number}} opts
   */
  constructor(name, material, parent, opts = {}) {
    this.name = name;
    this.material = material;
    this.parent = parent;
    this.maxVerts = opts.verts || 32768;
    this.maxIndices = opts.indices || this.maxVerts * 2;
    /** start capacity: a pool that had to grow shrinks back towards it (see remove) */
    /** first growth target (0 = none): see roadmesh.js start capacities */
    this.growVerts = opts.growVerts || 0;
    this.growIndices = opts.growIndices || 0;
    this.grewAt = -1e9;
    this.baseVerts = this.maxVerts;
    this.baseIndices = this.maxIndices;
    this.shrinks = 0;
    this.maxInstances = opts.instances || 64;
    this.castShadow = !!opts.castShadow;
    this.receiveShadow = opts.receiveShadow !== false;
    this.renderOrder = opts.renderOrder || 0;
    /** names of the half-float attributes (from the first geometry) */
    this._half = null;
    this.mesh = null;
    this.live = 0;
    this.usedVerts = 0;
    this.usedIndices = 0;
    this.grows = 0;
    this.compactions = 0;
  }

  _create() {
    const mesh = new THREE.BatchedMesh(this.maxInstances, this.maxVerts, this.maxIndices, this.material);
    mesh.name = 'roads:' + this.name;
    mesh.frustumCulled = false;
    mesh.perObjectFrustumCulled = true;
    mesh.sortObjects = false;
    mesh.castShadow = this.castShadow;
    mesh.receiveShadow = this.receiveShadow;
    mesh.renderOrder = this.renderOrder;
    mesh.matrixAutoUpdate = false;
    this.parent.add(mesh);
    this.mesh = mesh;
  }

  /** add(geo) → handle {gid, iid, verts, indices} | null (the geometry is copied; dispose it yourself) */
  add(geo) {
    if (!geo) return null;
    const nv = geo.attributes.position.count;
    const ni = geo.index ? geo.index.count : 0;
    if (!this.mesh) {
      this.maxVerts = Math.max(this.maxVerts, nv * 2);
      this.maxIndices = Math.max(this.maxIndices, ni * 2);
      this._create();
    }
    const mesh = this.mesh;
    if (mesh.unusedVertexCount < nv || mesh.unusedIndexCount < ni) {
      // the tail is full: reclaim the holes of unloaded chunks first
      if (this.live === 0) {
        // nothing live (optimize() would keep its old end): restart at the front
        if (typeof mesh._nextVertexStart === 'number') {
          mesh._nextVertexStart = 0;
          mesh._nextIndexStart = 0;
        }
      } else if (this.usedVerts < this.maxVerts - mesh.unusedVertexCount || this.usedIndices < this.maxIndices - mesh.unusedIndexCount) {
        mesh.optimize();
      }
      this.compactions++;
      // grow only when the live data would leave less than (1 - COMPACT_FILL) free (else the next
      // few chunks would compact again right away); ×1.25 and at least 15 % headroom
      const needV = this.usedVerts + nv;
      const needI = this.usedIndices + ni;
      if (mesh.unusedVertexCount < nv || mesh.unusedIndexCount < ni || needV > this.maxVerts * COMPACT_FILL || needI > this.maxIndices * COMPACT_FILL) {
        // (a pool that started below its measured peak goes there in one step)
        const v = Math.ceil(Math.max(this.maxVerts * GROW, needV * 1.15, this.maxVerts < this.growVerts ? this.growVerts : 0));
        const i = Math.ceil(Math.max(this.maxIndices * GROW, needI * 1.15, this.maxIndices < this.growIndices ? this.growIndices : 0));
        mesh.setGeometrySize(v, i);
        this._flagHalf();
        this.maxVerts = v;
        this.maxIndices = i;
        this.grows++;
        this.grewAt = performance.now();
      }
    }
    if (this.live >= this.maxInstances) {
      this.maxInstances = Math.ceil(this.maxInstances * 1.5) + 8;
      mesh.setInstanceCount(this.maxInstances);
    }
    let gid;
    try {
      gid = mesh.addGeometry(geo, nv, ni);
    } catch (_) {
      return null;
    }
    if (!this._half) {
      this._half = [];
      for (const name in geo.attributes) if (geo.attributes[name].isFloat16BufferAttribute) this._half.push(name);
      this._flagHalf();
    }
    const iid = mesh.addInstance(gid);
    this.live++;
    this.usedVerts += nv;
    this.usedIndices += ni;
    return { gid, iid, verts: nv, indices: ni };
  }

  /** BatchedMesh builds its buffers as plain attributes: mark the half-float ones again */
  _flagHalf() {
    const g = this.mesh && this.mesh.geometry;
    if (!g || !this._half) return;
    for (let i = 0; i < this._half.length; i++) {
      const a = g.attributes[this._half[i]];
      if (a) a.isFloat16BufferAttribute = true;
    }
  }

  remove(h) {
    if (!h || !this.mesh) return;
    this.mesh.deleteGeometry(h.gid);
    this.live--;
    this.usedVerts -= h.verts;
    this.usedIndices -= h.indices;
    this._shrink();
  }

  /**
   * A pool that grew for a transient peak gives the memory back once the live data fills less
   * than SHRINK_FILL of it: compacts and reallocates at max(start size, live × SHRINK_ROOM)
   * (CPU + GPU; one re-upload, in the unload job that freed the space).
   */
  _shrink() {
    const mesh = this.mesh;
    if (!mesh || (this.maxVerts <= this.baseVerts && this.maxIndices <= this.baseIndices)) return;
    if (this.usedVerts > this.maxVerts * SHRINK_FILL || this.usedIndices > this.maxIndices * SHRINK_FILL) return;
    // (not right after a growth: hopping between a dense and a sparse district must not
    // reallocate the pool every time)
    if (performance.now() - this.grewAt < SHRINK_DELAY_MS) return;
    const v = Math.max(this.baseVerts, Math.ceil(this.usedVerts * SHRINK_ROOM));
    const i = Math.max(this.baseIndices, Math.ceil(this.usedIndices * SHRINK_ROOM));
    if (v > this.maxVerts * 0.8 && i > this.maxIndices * 0.8) return;
    try {
      if (this.live === 0) {
        if (typeof mesh._nextVertexStart === 'number') {
          mesh._nextVertexStart = 0;
          mesh._nextIndexStart = 0;
        }
      } else mesh.optimize();
      mesh.setGeometrySize(Math.min(v, this.maxVerts), Math.min(i, this.maxIndices));
    } catch (_) {
      return;
    }
    this._flagHalf();
    this.maxVerts = Math.min(v, this.maxVerts);
    this.maxIndices = Math.min(i, this.maxIndices);
    this.shrinks++;
  }

  stats() {
    return { live: this.live, verts: this.usedVerts, indices: this.usedIndices, maxVerts: this.maxVerts, maxIndices: this.maxIndices, grows: this.grows, compactions: this.compactions, shrinks: this.shrinks };
  }

  dispose() {
    if (this.mesh) {
      if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = null;
    }
    this.live = 0;
    this.usedVerts = 0;
    this.usedIndices = 0;
  }
}
