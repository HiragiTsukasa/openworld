// MUGEN CITY — boat wakes (module vspecial): a foam strip lying on the live water surface
// behind a hull — the churned centre track plus the two diverging Kelvin arms — that rides the
// waves, widens and fades with age. One mesh (one draw call) per wake, rebuilt per frame from a
// ring of stern samples; shared foam texture + material. Created lazily near the camera.
//
//   const wake = new Wake({width, arms, life, maxPts})
//   wake.feed(x, z, fx, fz, speed, intensity)   stern position + heading (unit) each frame
//   wake.update()                                rebuild (call after feed, per frame)
//   wake.clear() / wake.dispose()

import * as THREE from 'three';
import { G } from '../../core/game.js';

let sharedMat = null;
let sharedTex = null;
let users = 0;

function foamTexture() {
  if (sharedTex) return sharedTex;
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  // seeded foam: a soft base, streaks along the track (v) and many small bubbles, all wrapped
  // so the texture tiles in both directions
  let seed = 1337;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const blob = (x, y, r, a) => {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const cx = x + ox * S;
        const cy = y + oy * S;
        if (cx + r < 0 || cx - r > S || cy + r < 0 || cy - r > S) continue;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }
  };
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, 0, S, S);
  // streaks: elongated blobs along y
  for (let i = 0; i < 70; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = 10 + rnd() * 30;
    const a = 0.15 + rnd() * 0.3;
    for (let k = 0; k < len; k += 2) blob(x + Math.sin((y + k) * 0.12) * 1.5, y + k, 2 + rnd() * 2, a * 0.5);
  }
  for (let i = 0; i < 420; i++) blob(rnd() * S, rnd() * S, 1.5 + rnd() * rnd() * 7, 0.25 + rnd() * 0.5);
  // a few darker gaps (holes in the foam)
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 40; i++) blob(rnd() * S, rnd() * S, 3 + rnd() * 6, 0.5);
  // soft edges across the strip (u): the foam frays out into the water
  ctx.globalCompositeOperation = 'destination-in';
  const edge = ctx.createLinearGradient(0, 0, S, 0);
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(0.3, 'rgba(0,0,0,0.85)');
  edge.addColorStop(0.5, 'rgba(0,0,0,1)');
  edge.addColorStop(0.7, 'rgba(0,0,0,0.85)');
  edge.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  sharedTex = tex;
  return tex;
}

function material() {
  if (sharedMat) return sharedMat;
  sharedMat = new THREE.MeshLambertMaterial({
    color: 0xf4fbff,
    emissive: 0x000000,
    map: foamTexture(),
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  sharedMat.name = 'vs.wake';
  return sharedMat;
}

const STRIPS = 3;

export class Wake {
  /**
   * @param {{width?:number, arms?:number, life?:number, maxPts?:number, step?:number}} [o]
   */
  constructor(o) {
    const opts = o || {};
    this.width = opts.width > 0 ? opts.width : 2;
    this.arms = opts.arms >= 0 ? opts.arms : 1;
    this.life = opts.life > 0 ? opts.life : 7;
    this.n = Math.max(8, opts.maxPts | 0 || 64);
    this.step = opts.step > 0 ? opts.step : 1.6;
    const n = this.n;
    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.fx = new Float32Array(n);
    this.fz = new Float32Array(n);
    this.t = new Float64Array(n);
    this.k = new Float32Array(n);
    this.sp = new Float32Array(n);
    this.d = new Float32Array(n);
    this.head = -1;
    this.count = 0;
    this.dist = 0;
    const vCount = STRIPS * n * 2;
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(vCount * 3);
    this.col = new Float32Array(vCount * 4);
    this.uv = new Float32Array(vCount * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    const idx = new Uint16Array(STRIPS * (n - 1) * 6);
    let q = 0;
    // sample-major order: the live part of every strip is one draw range
    for (let j = 0; j < n - 1; j++) {
      for (let s = 0; s < STRIPS; s++) {
        const a = (s * n + j) * 2;
        const b = a + 2;
        // counter-clockwise seen from above (front face up)
        idx[q++] = a;
        idx[q++] = b;
        idx[q++] = a + 1;
        idx[q++] = a + 1;
        idx[q++] = b;
        idx[q++] = b + 1;
      }
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // normals: up (Lambert needs them)
    const nrm = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount; i++) nrm[i * 3 + 1] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    this.geo = geo;
    const mesh = new THREE.Mesh(geo, material());
    mesh.name = 'vs.wake';
    mesh.frustumCulled = false;
    mesh.renderOrder = 12; // after the (transparent) ocean, renderOrder 10
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    this.mesh = mesh;
    users++;
    if (G.scene) G.scene.add(mesh);
  }

  /** feeds the stern position (x, z), heading unit vector, speed (m/s) and intensity 0..1 */
  feed(x, z, fx, fz, speed, k) {
    const now = G.time.game;
    const n = this.n;
    if (this.head >= 0) {
      const h = this.head;
      const dx = x - this.px[h];
      const dz = z - this.pz[h];
      const dd = Math.hypot(dx, dz);
      if (dd < this.step && now - this.t[h] < 0.6) {
        // keep the newest point glued to the stern
        this.px[h] = x;
        this.pz[h] = z;
        this.fx[h] = fx;
        this.fz[h] = fz;
        this.k[h] = Math.max(this.k[h] * 0.9, k);
        return;
      }
      if (dd > 30) this.clear();
      else this.dist += dd;
    }
    const i = (this.head + 1) % n;
    this.head = i;
    this.px[i] = x;
    this.pz[i] = z;
    this.fx[i] = fx;
    this.fz[i] = fz;
    this.t[i] = now;
    this.k[i] = k;
    this.sp[i] = speed;
    this.d[i] = this.dist;
    if (this.count < n) this.count++;
  }

  clear() {
    this.head = -1;
    this.count = 0;
    this.dist = 0;
    this.mesh.visible = false;
  }

  /** rebuilds the strips (call once per frame) */
  update() {
    const water = G.water;
    if (!water || this.count < 2) {
      this.mesh.visible = false;
      return;
    }
    const now = G.time.game;
    const n = this.n;
    const P = this.pos;
    const C = this.col;
    const U = this.uv;
    const life = this.life;
    const hw0 = this.width * 0.5;
    let live = 0;
    for (let j = 0; j < n; j++) {
      const valid = j < this.count;
      const i = (this.head - j + n) % n;
      const age = valid ? now - this.t[i] : life;
      const f = Math.min(1, Math.max(0, age / life));
      const alive = valid && f < 1;
      if (alive) live = j + 1;
      const x = this.px[i];
      const z = this.pz[i];
      // lateral (left) of the heading at that sample
      const lx = this.fz[i];
      const lz = -this.fx[i];
      const k = alive ? this.k[i] : 0;
      const fade = (1 - f) * (1 - f);
      const v = this.d[i] / 7;
      for (let s = 0; s < STRIPS; s++) {
        let cx = x;
        let cz = z;
        let hw;
        let a;
        if (s === 0) {
          hw = hw0 * (0.6 + Math.sqrt(f) * 2.0);
          a = k * 0.8 * (1 - f) * Math.sqrt(1 - f) * Math.min(1, j / 2 + 0.4);
        } else {
          const side = s === 1 ? 1 : -1;
          const off = hw0 * 0.8 + age * this.sp[i] * 0.34;
          cx += lx * off * side;
          cz += lz * off * side;
          hw = 0.35 + f * 1.1;
          a = k * fade * 0.6 * this.arms * Math.min(1, j / 3);
        }
        const b = (s * n + j) * 2;
        const y = alive ? water.heightAt(cx, cz) + 0.06 : j > 0 ? P[(b - 2) * 3 + 1] : 0;
        P[b * 3] = cx + lx * hw;
        P[b * 3 + 1] = y;
        P[b * 3 + 2] = cz + lz * hw;
        P[b * 3 + 3] = cx - lx * hw;
        P[b * 3 + 4] = y;
        P[b * 3 + 5] = cz - lz * hw;
        C[b * 4] = 1;
        C[b * 4 + 1] = 1;
        C[b * 4 + 2] = 1;
        C[b * 4 + 3] = a;
        C[b * 4 + 4] = 1;
        C[b * 4 + 5] = 1;
        C[b * 4 + 6] = 1;
        C[b * 4 + 7] = a;
        const vv = s === 0 ? v : v * 1.7 + s * 0.37;
        U[b * 2] = 0;
        U[b * 2 + 1] = vv;
        U[b * 2 + 2] = 1;
        U[b * 2 + 3] = vv;
      }
    }
    if (live < 2) {
      this.mesh.visible = false;
      return;
    }
    // foam is lit by the sky as much as by the sun: lift it a little with the ambient colour
    const sky = G.sky;
    if (sky && sky.ambientColor && sharedMat) sharedMat.emissive.copy(sky.ambientColor).multiplyScalar(0.28);
    const g = this.geo;
    g.setDrawRange(0, (live - 1) * STRIPS * 6);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.uv.needsUpdate = true;
    this.mesh.visible = true;
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geo.dispose();
    users--;
    if (users <= 0 && sharedMat) {
      sharedMat.dispose();
      sharedMat = null;
      if (sharedTex) sharedTex.dispose();
      sharedTex = null;
      users = 0;
    }
  }
}
