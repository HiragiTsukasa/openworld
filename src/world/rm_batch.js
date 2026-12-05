// MUGEN CITY — variable-size BatchedMesh pool (one draw call per material for every chunk).
//
// Chunk providers add one geometry per chunk and material; the pool grows its buffers (×1.5)
// and compacts them (BatchedMesh.optimize) when free space runs out, so memory stays bounded by
// what is loaded. All geometries must share one attribute set (see rm_geo.MeshBuf).

import * as THREE from 'three';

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
    this.maxInstances = opts.instances || 64;
    this.castShadow = !!opts.castShadow;
    this.receiveShadow = opts.receiveShadow !== false;
    this.renderOrder = opts.renderOrder || 0;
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
      // compact (a full re-upload) only when at most 60 % is live, else grow ×1.6 so that
      // compactions stay rare while streaming
      if (this.usedVerts + nv <= this.maxVerts * 0.6 && this.usedIndices + ni <= this.maxIndices * 0.6) {
        mesh.optimize();
        this.compactions++;
      }
      if (mesh.unusedVertexCount < nv || mesh.unusedIndexCount < ni) {
        const v = Math.ceil(Math.max(this.maxVerts * 1.6, this.usedVerts + nv * 2));
        const i = Math.ceil(Math.max(this.maxIndices * 1.6, this.usedIndices + ni * 2));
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
    let gid;
    try {
      gid = mesh.addGeometry(geo, nv, ni);
    } catch (_) {
      return null;
    }
    const iid = mesh.addInstance(gid);
    this.live++;
    this.usedVerts += nv;
    this.usedIndices += ni;
    return { gid, iid, verts: nv, indices: ni };
  }

  remove(h) {
    if (!h || !this.mesh) return;
    this.mesh.deleteGeometry(h.gid);
    this.live--;
    this.usedVerts -= h.verts;
    this.usedIndices -= h.indices;
  }

  stats() {
    return { live: this.live, verts: this.usedVerts, indices: this.usedIndices, maxVerts: this.maxVerts, grows: this.grows, compactions: this.compactions };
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
