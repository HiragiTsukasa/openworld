// MUGEN CITY — variable-size BatchedMesh pool (one draw call per material for every chunk).
//
// Chunk providers add one geometry per chunk and material. BatchedMesh only appends at the end
// of its buffers, so when the tail runs out the pool first compacts (BatchedMesh.optimize: moves
// the live ranges down, partial re-upload) and only grows (setGeometrySize: a new buffer and a
// full re-upload, a hitch) when the live data would fill more than COMPACT_FILL of it. Start
// sizes come from the owner (measured steady state per quality, roadmesh.js) so that a session
// rarely grows at all; memory stays bounded by what is loaded. All geometries must share one
// attribute set (see rm_geo.MeshBuf).

import * as THREE from 'three';

/** compaction is preferred while the live data fills at most this share of the buffers */
const COMPACT_FILL = 0.88;
/** growth factor when compaction cannot make enough room */
const GROW = 1.25;

export class VarBatch {
  /**
   * @param {string} name
   * @param {THREE.Material} material
   * @param {THREE.Object3D} parent
   * @param {{verts?: number, indices?: number, instances?: number, castShadow?: boolean, receiveShadow?: boolean, renderOrder?: number, packNormals?: boolean}} opts
   */
  constructor(name, material, parent, opts = {}) {
    this.name = name;
    this.material = material;
    this.parent = parent;
    this.maxVerts = opts.verts || 32768;
    this.maxIndices = opts.indices || this.maxVerts * 2;
    this.maxInstances = opts.instances || 64;
    this.castShadow = !!opts.castShadow;
    this.receiveShadow = opts.receiveShadow !== false;
    this.renderOrder = opts.renderOrder || 0;
    /** store normals as normalized Int8 (unit vectors; 9 bytes less per vertex) */
    this.packNormals = opts.packNormals !== false;
    this._nScratch = null;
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
        const v = Math.ceil(Math.max(this.maxVerts * GROW, needV * 1.15));
        const i = Math.ceil(Math.max(this.maxIndices * GROW, needI * 1.15));
        mesh.setGeometrySize(v, i);
        this.maxVerts = v;
        this.maxIndices = i;
        this.grows++;
      }
    }
    if (this.live >= this.maxInstances) {
      this.maxInstances = Math.ceil(this.maxInstances * 1.5) + 8;
      mesh.setInstanceCount(this.maxInstances);
    }
    const origNormal = this.packNormals ? this._packNormals(geo) : null;
    let gid;
    try {
      gid = mesh.addGeometry(geo, nv, ni);
    } catch (_) {
      return null;
    } finally {
      if (origNormal) geo.setAttribute('normal', origNormal);
    }
    const iid = mesh.addInstance(gid);
    this.live++;
    this.usedVerts += nv;
    this.usedIndices += ni;
    return { gid, iid, verts: nv, indices: ni };
  }

  /**
   * swaps a Float32 normal attribute for a normalized Int8 copy (scratch, reused) so that the
   * batch stores 3 instead of 12 bytes per vertex normal → the original attribute | null
   */
  _packNormals(geo) {
    const na = geo.attributes.normal;
    if (!na || na.normalized || !(na.array instanceof Float32Array) || na.itemSize !== 3) return null;
    const n = na.count * 3;
    let s = this._nScratch;
    if (!s || s.length < n) s = this._nScratch = new Int8Array(Math.ceil(n * 1.25));
    const src = na.array;
    for (let k = 0; k < n; k++) {
      const v = src[k];
      s[k] = v >= 1 ? 127 : v <= -1 ? -127 : Math.round(v * 127);
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(s.subarray(0, n), 3, true));
    return na;
  }

  remove(h) {
    if (!h || !this.mesh) return;
    this.mesh.deleteGeometry(h.gid);
    this.live--;
    this.usedVerts -= h.verts;
    this.usedIndices -= h.indices;
  }

  stats() {
    return { live: this.live, verts: this.usedVerts, indices: this.usedIndices, maxVerts: this.maxVerts, maxIndices: this.maxIndices, grows: this.grows, compactions: this.compactions };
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
    this._nScratch = null;
  }
}
