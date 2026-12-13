// MUGEN CITY — props: rendering (pure helper used by props.js, no system).
//
// * Static props of a LOD0 chunk are merged per bucket into ≤ 6 meshes: `big` (vertex-coloured
//   PBR: poles, lights, vending bodies, wires), `small` (same material, hidden beyond
//   `smallDist`), `sign` (atlas, emissive map), `glass`, `cloth` (wind), `glow` (additive light
//   cones + ground pools, night only). Each prop remembers its vertex ranges so it can be hidden
//   (collapsed) when it breaks away, and named ranges (signal lenses) can switch glow codes.
// * Moved / dynamic props are drawn by a small global pool of BatchedMeshes (paint, sign,
//   glass): one instance per prop part, matrices synced from the physics body.
// * Far lamps (LOD1 chunks and distant LOD0 lamps) are one THREE.Points cloud (night only).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { Kit, SLOT, SLOT_COUNT, templateGeometry } from './prop_kit.js';
import { MODELS } from './prop_models.js';
import { DEFS, KIND_LIST } from './prop_defs.js';

export const B_BIG = 0;
export const B_SMALL = 1;
export const B_SIGN = 2;
export const B_GLASS = 3;
export const B_CLOTH = 4;
export const B_GLOW = 5;
export const BUCKETS = 6;

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s1 = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();

function nightFactor() {
  const M = G.materials;
  if (M && Number.isFinite(M.night)) return M.night;
  if (G.sky && Number.isFinite(G.sky.night)) return G.sky.night;
  const h = G.time ? G.time.hour : 12;
  return h < 5 || h > 19.5 ? 1 : h < 6.5 ? (6.5 - h) / 1.5 : h > 18 ? (h - 18) / 1.5 : 0;
}

/** glow texture: left half radial pool, right half vertical cone gradient */
function makeGlowTexture() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 64;
  const g = cv.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // wide, soft pool: bright core under the lamp, long falloff (reads as light, not a disc)
  r.addColorStop(0, 'rgba(255,255,255,0.46)');
  r.addColorStop(0.2, 'rgba(255,255,255,0.36)');
  r.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  r.addColorStop(0.72, 'rgba(255,255,255,0.06)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const l = g.createLinearGradient(0, 0, 0, 64);
  l.addColorStop(0, 'rgba(255,255,255,0.15)');
  l.addColorStop(0.25, 'rgba(255,255,255,0.065)');
  l.addColorStop(0.7, 'rgba(255,255,255,0.015)');
  l.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = l;
  g.fillRect(64, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  t.name = 'props:glow';
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export class PropRender {
  constructor(atlas) {
    this.atlas = atlas;
    this.templates = new Map();
    this.uNight = { value: 0 };
    this.uNightOff = { value: 0 }; // power cut: lamp heads / screens of dark chunks
    this.uGlowK = { value: 3.4 };
    this.uTime = { value: 0 };
    this.uWind = { value: 0.5 };
    this.glowTex = makeGlowTexture();
    this.mats = this._materials();
    this.pool = null;
    this.far = null;
    this.smallDist = 140;
    this.detailDist = 220;
  }

  // ---- materials -----------------------------------------------------------------------------------

  _paintMaterial(nightU) {
    const nightUniform = nightU || this.uNight;
    let normalMap = null;
    try {
      normalMap = G.textures ? G.textures.get('metal_painted', { type: 'normal' }) : null;
    } catch (_) {
      normalMap = null;
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, normalMap, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 0.9 });
    mat.name = 'props_paint';
    try {
      if (G.materials && G.materials.applyWetness) G.materials.applyWetness(mat, { snow: true });
    } catch (_) {
      /* optional */
    }
    const inner = mat.onBeforeCompile;
    const innerKey = mat.customProgramCacheKey;
    const self = this;
    mat.onBeforeCompile = (shader, renderer) => {
      if (typeof inner === 'function' && inner !== THREE.Material.prototype.onBeforeCompile) inner.call(mat, shader, renderer);
      shader.uniforms.uPropNight = nightUniform;
      shader.uniforms.uPropGlowK = self.uGlowK;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aMat;\nvarying vec3 vPropMat;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPropMat = aMat;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPropMat;\nuniform float uPropNight;\nuniform float uPropGlowK;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nroughnessFactor *= max(vPropMat.x, 0.04);\nmetalnessFactor *= vPropMat.y;')
        .replace(
          '#include <lights_physical_fragment>',
          '{ float gc = vPropMat.z * 5.1; float ge = 0.0;\n' +
            '  if (gc > 0.01) { if (gc < 1.5) ge = gc * uPropNight; else if (gc < 3.5) ge = (gc - 2.0) * 1.1; else ge = (gc - 4.0) * mix(0.3, 1.0, uPropNight); }\n' +
            '  #ifdef USE_COLOR\n  totalEmissiveRadiance += vColor.rgb * ge * uPropGlowK;\n  #endif\n}\n#include <lights_physical_fragment>'
        );
    };
    mat.customProgramCacheKey = () => (typeof innerKey === 'function' ? innerKey.call(mat) : '') + '|props-paint';
    return mat;
  }

  _materials() {
    const A = this.atlas;
    const paint = this._paintMaterial();
    const paintB = this._paintMaterial();
    // power cut variants (same programs, lamps / screens off)
    const paintDark = this._paintMaterial(this.uNightOff);
    paintDark.name = 'props_paint_dark';
    const sign = new THREE.MeshStandardMaterial({ map: A.map, emissiveMap: A.emissive, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.55, metalness: 0.05 });
    sign.name = 'props_sign';
    const signB = sign.clone();
    let glass;
    try {
      glass = G.materials && G.materials.glass ? G.materials.glass(0x9fb4c2, { opacity: 0.32 }) : null;
    } catch (_) {
      glass = null;
    }
    if (!glass) glass = new THREE.MeshStandardMaterial({ color: 0x9fb4c2, transparent: true, opacity: 0.3, roughness: 0.08, metalness: 0.2, depthWrite: false });
    const glassB = new THREE.MeshStandardMaterial({ color: 0x9fb4c2, transparent: true, opacity: 0.3, roughness: 0.08, metalness: 0.2, depthWrite: false });
    const cloth = new THREE.MeshStandardMaterial({ map: A.map, roughness: 0.85, metalness: 0 });
    cloth.name = 'props_cloth';
    const self = this;
    cloth.onBeforeCompile = (shader) => {
      shader.uniforms.uPropTime = self.uTime;
      shader.uniforms.uPropWind = self.uWind;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 color;\nuniform float uPropTime;\nuniform float uPropWind;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n{ float w = color.r; float ph = position.x * 0.9 + position.z * 0.7;\n' +
            '  transformed += objectNormal * w * uPropWind * (sin(uPropTime * 3.3 + ph + position.y * 1.6) * 0.09 + sin(uPropTime * 7.1 + ph * 1.7) * 0.025); }'
        );
    };
    cloth.customProgramCacheKey = () => 'props-cloth';
    const glow = new THREE.MeshBasicMaterial({ map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, opacity: 0 });
    glow.name = 'props_glow';
    // light cones (u > 0.5) fade where their surface is seen edge-on, so they read as a soft
    // volume instead of a solid triangle; ground pools (u < 0.5) are left alone
    glow.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vGlowF;\nvarying float vGlowD;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvGlowF = abs(dot(normalize(normalMatrix * normal), normalize(-mvPosition.xyz)));\nvGlowD = -mvPosition.z;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vGlowF;\nvarying float vGlowD;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n#ifdef USE_MAP\nif (vMapUv.x > 0.5) diffuseColor.a *= vGlowF * vGlowF * smoothstep(1.5, 7.0, vGlowD);\nelse diffuseColor.a *= smoothstep(0.3, 2.0, vGlowD);\n#endif');
    };
    glow.customProgramCacheKey = () => 'props-glow';
    const signDark = sign.clone();
    signDark.name = 'props_sign_dark';
    signDark.emissiveIntensity = 0.06;
    return { paint, paintB, paintDark, sign, signB, signDark, glass, glassB, cloth, glow };
  }

  // ---- templates -------------------------------------------------------------------------------------

  /** template(kindId, v) → Template (cached) */
  template(kindId, v) {
    const key = kindId * 1024 + v;
    let t = this.templates.get(key);
    if (t) return t;
    const kind = KIND_LIST[kindId];
    const k = new Kit();
    k.uvScale = 0.5;
    try {
      MODELS[kind](k, v, this.atlas);
    } catch (err) {
      if (G.debug && G.debug.log) G.debug.log('props', 'model ' + kind + ' failed: ' + (err && err.message));
      k.c(0xff00ff).m(0.5, 0).box(0, 0.5, 0, 0.5, 1, 0.5);
    }
    t = k.finish();
    t.kind = kind;
    t.def = DEFS[kind];
    t.dynGeo = [null, null, null, null, null];
    t.dynGeoDark = [null, null, null, null, null];
    this.templates.set(key, t);
    return t;
  }

  /** bucket of a template slot for a def */
  static bucketOf(slot, def) {
    if (slot === SLOT.PAINT) return def.size === 'big' ? B_BIG : B_SMALL;
    if (slot === SLOT.SIGN) return B_SIGN;
    if (slot === SLOT.GLASS) return B_GLASS;
    if (slot === SLOT.CLOTH) return B_CLOTH;
    return B_GLOW;
  }

  // ---- chunk meshes ------------------------------------------------------------------------------------

  /**
   * *buildChunk(cd, ox, oz) — generator merging every visible record of chunk data `cd` (records
   * with `state === 0`) plus `cd.wires` / `cd.pools` into bucket meshes positioned at (ox, 0, oz).
   * Fills rec.rng = [bucket, start, count, ...] and rec.mk = {name: [bucket, start, count]}.
   */
  *buildChunk(cd, ox, oz) {
    const recs = cd.list;
    // staged rebuild: new ranges go to rec.rng2 / rec.mk2 until the caller swaps the meshes in
    const RK = cd.stage ? 'rng2' : 'rng';
    const MK = cd.stage ? 'mk2' : 'mk';
    const vCount = new Int32Array(BUCKETS);
    const iCount = new Int32Array(BUCKETS);
    let t0 = performance.now();
    for (let r = 0; r < recs.length; r++) {
      const rec = recs[r];
      if (rec.state !== 0) continue;
      const t = this.template(rec.def.id, rec.v);
      for (let s = 0; s < SLOT_COUNT; s++) {
        const sd = t.slots[s];
        if (!sd) continue;
        const b = PropRender.bucketOf(s, rec.def);
        vCount[b] += sd.p.length / 3;
        iCount[b] += sd.i.length;
      }
      if ((r & 31) === 31 && performance.now() - t0 > 0.6) {
        yield;
        t0 = performance.now();
      }
    }
    // wires: crossed ribbons → 4 verts / segment point
    if (cd.wires) {
      for (const w of cd.wires) {
        const n = w.pts.length / 3;
        vCount[B_BIG] += n * 4;
        iCount[B_BIG] += (n - 1) * 24;
      }
    }
    const pools = cd.pools || [];
    vCount[B_GLOW] += pools.length * 4;
    iCount[B_GLOW] += pools.length * 6;
    // allocate
    const buf = [];
    for (let b = 0; b < BUCKETS; b++) {
      const nv = vCount[b];
      if (nv === 0) {
        buf.push(null);
        continue;
      }
      buf.push({
        p: new Float32Array(nv * 3),
        n: new Int8Array(nv * 3),
        u: new Float32Array(nv * 2),
        c: new Uint8Array(nv * 3),
        m: new Uint8Array(nv * 3),
        i: nv > 65535 ? new Uint32Array(iCount[b]) : new Uint16Array(iCount[b]),
        v: 0,
        ii: 0,
      });
    }
    // fill
    for (let r = 0; r < recs.length; r++) {
      const rec = recs[r];
      if (rec.state !== 0) continue;
      const t = this.template(rec.def.id, rec.v);
      const rng = [];
      const px = rec.pos.x - ox;
      const py = rec.pos.y;
      const pz = rec.pos.z - oz;
      const q = rec.quat;
      const c = Math.cos(rec.yaw);
      const sn = Math.sin(rec.yaw);
      for (let s = 0; s < SLOT_COUNT; s++) {
        const sd = t.slots[s];
        if (!sd) continue;
        const b = PropRender.bucketOf(s, rec.def);
        const B = buf[b];
        const start = B.v;
        const nv = sd.p.length / 3;
        for (let k = 0; k < nv; k++) {
          const x = sd.p[k * 3], y = sd.p[k * 3 + 1], z = sd.p[k * 3 + 2];
          const nx = sd.n[k * 3], ny = sd.n[k * 3 + 1], nz = sd.n[k * 3 + 2];
          const o = (start + k) * 3;
          if (q) {
            _p.set(x, y, z).applyQuaternion(q);
            _n.set(nx, ny, nz).applyQuaternion(q);
            B.p[o] = _p.x + px;
            B.p[o + 1] = _p.y + py;
            B.p[o + 2] = _p.z + pz;
            B.n[o] = Math.round(_n.x * 127);
            B.n[o + 1] = Math.round(_n.y * 127);
            B.n[o + 2] = Math.round(_n.z * 127);
          } else {
            B.p[o] = x * c + z * sn + px;
            B.p[o + 1] = y + py;
            B.p[o + 2] = -x * sn + z * c + pz;
            B.n[o] = Math.round((nx * c + nz * sn) * 127);
            B.n[o + 1] = Math.round(ny * 127);
            B.n[o + 2] = Math.round((-nx * sn + nz * c) * 127);
          }
          B.u[(start + k) * 2] = sd.u[k * 2];
          B.u[(start + k) * 2 + 1] = sd.u[k * 2 + 1];
        }
        B.c.set(sd.c, start * 3);
        B.m.set(sd.m, start * 3);
        const ib = B.ii;
        for (let k = 0; k < sd.i.length; k++) B.i[ib + k] = sd.i[k] + start;
        B.ii += sd.i.length;
        B.v += nv;
        rng.push(b, start, nv);
      }
      rec[RK] = rng;
      if (t.marks) {
        rec[MK] = {};
        for (const name in t.marks) {
          const mk = t.marks[name];
          const b = PropRender.bucketOf(mk.slot, rec.def);
          // the template slot starts where this record's range in bucket b starts
          let base = -1;
          for (let k = 0; k < rng.length; k += 3) if (rng[k] === b) base = rng[k + 1];
          if (base >= 0) rec[MK][name] = [b, base + mk.start, mk.count];
        }
      } else rec[MK] = null;
      if ((r & 15) === 15 && performance.now() - t0 > 0.6) {
        yield;
        t0 = performance.now();
      }
    }
    // wires
    if (cd.wires) {
      const B = buf[B_BIG];
      for (const w of cd.wires) {
        const n = w.pts.length / 3;
        const col = w.col;
        for (let pass = 0; pass < 2; pass++) {
          const base = B.v;
          for (let k = 0; k < n; k++) {
            const a = Math.max(0, k - 1);
            const bb = Math.min(n - 1, k + 1);
            let tx = w.pts[bb * 3] - w.pts[a * 3];
            let ty = w.pts[bb * 3 + 1] - w.pts[a * 3 + 1];
            let tz = w.pts[bb * 3 + 2] - w.pts[a * 3 + 2];
            const tl = Math.hypot(tx, ty, tz) || 1;
            tx /= tl;
            ty /= tl;
            tz /= tl;
            let sx, sy, sz;
            if (pass === 0) {
              sx = -tz;
              sy = 0;
              sz = tx;
            } else {
              sx = -ty * tx;
              sy = tx * tx + tz * tz;
              sz = -ty * tz;
            }
            const sl = Math.hypot(sx, sy, sz) || 1;
            const hw = w.w * 0.5;
            sx = (sx / sl) * hw;
            sy = (sy / sl) * hw;
            sz = (sz / sl) * hw;
            const x = w.pts[k * 3] - ox, y = w.pts[k * 3 + 1], z = w.pts[k * 3 + 2] - oz;
            for (const sg of [-1, 1]) {
              const o = B.v * 3;
              B.p[o] = x + sx * sg;
              B.p[o + 1] = y + sy * sg;
              B.p[o + 2] = z + sz * sg;
              B.n[o] = 0;
              B.n[o + 1] = 127;
              B.n[o + 2] = 0;
              B.u[B.v * 2] = sg > 0 ? 1 : 0;
              B.u[B.v * 2 + 1] = k;
              B.c[o] = col[0];
              B.c[o + 1] = col[1];
              B.c[o + 2] = col[2];
              B.m[o] = 170;
              B.m[o + 1] = 40;
              B.m[o + 2] = 0;
              B.v++;
            }
          }
          for (let k = 0; k < n - 1; k++) {
            const a = base + k * 2;
            const I = B.i;
            let ii = B.ii;
            I[ii++] = a;
            I[ii++] = a + 1;
            I[ii++] = a + 3;
            I[ii++] = a;
            I[ii++] = a + 3;
            I[ii++] = a + 2;
            I[ii++] = a;
            I[ii++] = a + 3;
            I[ii++] = a + 1;
            I[ii++] = a;
            I[ii++] = a + 2;
            I[ii++] = a + 3;
            B.ii = ii;
          }
        }
      }
    }
    // ground pools (additive, radial half of the glow texture)
    if (pools.length) {
      const B = buf[B_GLOW];
      for (const pl of pools) {
        const base = B.v;
        const r = pl.r;
        const corners = [[-r, r, 0, 0], [r, r, 0.5, 0], [r, -r, 0.5, 1], [-r, -r, 0, 1]];
        for (const [dx, dz, u, v] of corners) {
          const o = B.v * 3;
          B.p[o] = pl.x - ox + dx;
          B.p[o + 1] = pl.y;
          B.p[o + 2] = pl.z - oz + dz;
          B.n[o + 1] = 127;
          B.u[B.v * 2] = u;
          B.u[B.v * 2 + 1] = v;
          B.c[o] = pl.col[0];
          B.c[o + 1] = pl.col[1];
          B.c[o + 2] = pl.col[2];
          B.v++;
        }
        const I = B.i;
        I[B.ii++] = base;
        I[B.ii++] = base + 1;
        I[B.ii++] = base + 2;
        I[B.ii++] = base;
        I[B.ii++] = base + 2;
        I[B.ii++] = base + 3;
        pl.rng = [B_GLOW, base, 4];
        if (pl.rec && pl.rec[RK]) pl.rec[RK].push(B_GLOW, base, 4);
      }
    }
    // meshes
    const meshes = new Array(BUCKETS).fill(null);
    const M = this.mats;
    const matOf = [M.paint, M.paint, M.sign, M.glass, M.cloth, M.glow];
    for (let b = 0; b < BUCKETS; b++) {
      const B = buf[b];
      if (!B || B.v === 0) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(B.p, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(B.n, 3, true));
      g.setAttribute('uv', new THREE.BufferAttribute(B.u, 2));
      g.setAttribute('color', new THREE.BufferAttribute(B.c, 3, true));
      g.setAttribute('aMat', new THREE.BufferAttribute(B.m, 3, true));
      g.setIndex(new THREE.BufferAttribute(B.i, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const mesh = new THREE.Mesh(g, matOf[b]);
      mesh.name = 'props:' + b;
      mesh.position.set(ox, 0, oz);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      // only the big bucket (poles, lights, shelters, vending machines, billboards…) casts into the
      // sun map: small street furniture and signs sit on / against surfaces (no visible gap) and
      // each merged chunk mesh would otherwise cost the whole 256 m chunk again in the shadow pass
      mesh.castShadow = b === B_BIG;
      mesh.receiveShadow = b !== B_GLOW && b !== B_GLASS;
      if (b === B_GLOW) {
        mesh.renderOrder = 12;
        mesh.visible = false;
      }
      if (b === B_GLASS) mesh.renderOrder = 6;
      meshes[b] = mesh;
    }
    return meshes;
  }

  /** collapse(rec, meshes) — hides a record's static ranges (degenerate triangles) */
  collapse(rec, meshes) {
    const rng = rec.rng;
    if (!rng || !meshes) return;
    for (let k = 0; k < rng.length; k += 3) {
      const mesh = meshes[rng[k]];
      if (!mesh) continue;
      const attr = mesh.geometry.attributes.position;
      const a = attr.array;
      const s = rng[k + 1];
      const n = rng[k + 2];
      const x = a[s * 3], y = a[s * 3 + 1] - 500, z = a[s * 3 + 2];
      for (let v = s; v < s + n; v++) {
        a[v * 3] = x;
        a[v * 3 + 1] = y;
        a[v * 3 + 2] = z;
      }
      attr.addUpdateRange(s * 3, n * 3);
      attr.needsUpdate = true;
    }
    rec.rng = null;
  }

  /** setGlow(meshes, mk, code) — glow code (see prop_kit.js) on a named range */
  setGlow(meshes, mk, code) {
    if (!mk || !meshes) return;
    const mesh = meshes[mk[0]];
    if (!mesh) return;
    const attr = mesh.geometry.attributes.aMat;
    const a = attr.array;
    const v = Math.round(Math.min(5.1, code) * 50);
    const s = mk[1];
    const n = mk[2];
    for (let k = s; k < s + n; k++) a[k * 3 + 2] = v;
    attr.addUpdateRange(s * 3, n * 3);
    attr.needsUpdate = true;
  }

  disposeMeshes(meshes) {
    if (!meshes) return;
    for (const m of meshes) {
      if (!m) continue;
      if (m.parent) m.parent.remove(m);
      m.geometry.dispose();
    }
  }

  // ---- dynamic pool --------------------------------------------------------------------------------------

  _ensurePool() {
    if (this.pool) return this.pool;
    const scene = G.scene || (G.renderer && G.renderer.scene);
    if (!scene) return null;
    const M = this.mats;
    const mk = (mat, inst, verts, idx, shadow) => {
      const bm = new THREE.BatchedMesh(inst, verts, idx, mat);
      bm.frustumCulled = false;
      bm.castShadow = shadow;
      bm.receiveShadow = true;
      bm.sortObjects = false;
      scene.add(bm);
      return bm;
    };
    // (geometry space starts at an eighth of the limit and doubles on demand: the 160 k vertex
    // pool held 7 MB on the CPU and the GPU for the few templates a session knocks over)
    const lim = [[160000, 360000], [16000, 32000], [4000, 8000]];
    this.pool = {
      meshes: [mk(M.paintB, 320, lim[0][0] >> 3, lim[0][1] >> 3, true), mk(M.signB, 160, lim[1][0] >> 3, lim[1][1] >> 3, true), mk(M.glassB, 32, lim[2][0] >> 2, lim[2][1] >> 2, false)],
      caps: [[lim[0][0] >> 3, lim[0][1] >> 3], [lim[1][0] >> 3, lim[1][1] >> 3], [lim[2][0] >> 2, lim[2][1] >> 2]],
      limits: lim,
      slots: [SLOT.PAINT, SLOT.SIGN, SLOT.GLASS],
      geos: new Map(),
      live: 0,
    };
    return this.pool;
  }

  /** grows the geometry space of a dynamic pool mesh (doubling, up to its limit) to fit `g` */
  _dynRoom(pool, pi, g) {
    const bm = pool.meshes[pi];
    const cap = pool.caps && pool.caps[pi];
    const lim = pool.limits && pool.limits[pi];
    if (!cap || !lim || typeof bm.setGeometrySize !== 'function') return;
    const nv = g.attributes.position.count;
    const ni = g.index ? g.index.count : 0;
    if (bm.unusedVertexCount >= nv && bm.unusedIndexCount >= ni) return;
    let v = cap[0];
    let i = cap[1];
    const usedV = cap[0] - bm.unusedVertexCount;
    const usedI = cap[1] - bm.unusedIndexCount;
    while (v < lim[0] && v - usedV < nv) v = Math.min(lim[0], v * 2);
    while (i < lim[1] && i - usedI < ni) i = Math.min(lim[1], i * 2);
    if (v === cap[0] && i === cap[1]) return;
    bm.setGeometrySize(v, i);
    cap[0] = v;
    cap[1] = i;
  }

  _dynGeoId(pool, pi, t, dark) {
    const key = (t.def.id * 1024 + (t.v | 0)) * 8 + pi * 2 + (dark ? 1 : 0);
    let id = pool.geos.get(key);
    if (id !== undefined) return id;
    const sd = t.slots[pool.slots[pi]];
    if (!sd) return -1;
    let src = sd;
    if (dark) {
      src = Object.assign({}, sd, { m: sd.m.slice() });
      for (let k = 2; k < src.m.length; k += 3) if (src.m[k] < 100) src.m[k] = 0;
    }
    const g = templateGeometry(src);
    try {
      this._dynRoom(pool, pi, g);
      id = pool.meshes[pi].addGeometry(g);
    } catch (_) {
      id = -1;
    }
    g.dispose();
    pool.geos.set(key, id);
    return id;
  }

  /** addDyn(rec, dark) → array of [poolIndex, instanceId] (empty when the pool is full) */
  addDyn(rec, dark) {
    const pool = this._ensurePool();
    const out = [];
    if (!pool) return out;
    const t = this.template(rec.def.id, rec.v);
    t.v = rec.v;
    for (let pi = 0; pi < pool.meshes.length; pi++) {
      if (!t.slots[pool.slots[pi]]) continue;
      const gid = this._dynGeoId(pool, pi, t, dark);
      if (gid < 0) continue;
      let iid = -1;
      try {
        iid = pool.meshes[pi].addInstance(gid);
      } catch (_) {
        iid = -1;
      }
      if (iid >= 0) out.push(pi, iid);
    }
    pool.live++;
    return out;
  }

  setDynMatrix(dyn, pos, quat) {
    if (!dyn || !this.pool) return;
    _m4.compose(pos, quat, _s1);
    for (let k = 0; k < dyn.length; k += 2) this.pool.meshes[dyn[k]].setMatrixAt(dyn[k + 1], _m4);
  }

  removeDyn(dyn) {
    if (!dyn || !this.pool) return;
    for (let k = 0; k < dyn.length; k += 2) {
      try {
        this.pool.meshes[dyn[k]].deleteInstance(dyn[k + 1]);
      } catch (_) {
        /* already gone */
      }
    }
    this.pool.live--;
  }

  // ---- far lamps ---------------------------------------------------------------------------------------

  _ensureFar() {
    if (this.far) return this.far;
    const scene = G.scene || (G.renderer && G.renderer.scene);
    if (!scene) return null;
    const cap = 6000;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(cap * 3);
    const col = new Float32Array(cap * 3);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.glowTex }, uNight: this.uNight, uScale: { value: 400 } },
      vertexShader:
        'attribute vec3 color; varying vec3 vC; varying float vA; uniform float uScale; uniform float uNight;\n' +
        'void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); float d = -mv.z; vC = color;\n' +
        ' vA = smoothstep(60.0, 140.0, d) * uNight * (1.0 - smoothstep(2500.0, 4200.0, d));\n' +
        ' gl_PointSize = clamp(4.5 * uScale / max(d, 1.0), 1.5, 26.0); gl_Position = projectionMatrix * mv; }',
      fragmentShader:
        'uniform sampler2D uMap; varying vec3 vC; varying float vA;\n' +
        'void main(){ vec2 uv = vec2(gl_PointCoord.x * 0.5, 1.0 - gl_PointCoord.y); vec4 t = texture2D(uMap, uv); float a = t.a * vA; if (a < 0.004) discard; gl_FragColor = vec4(vC * a * 1.6, a); }',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 13;
    pts.visible = false;
    pts.name = 'props:farLamps';
    scene.add(pts);
    this.far = { pts, pos, col, cap, count: 0 };
    return this.far;
  }

  /** setFarLamps(list of chunk data) — rebuilds the point cloud from cd.lamps (x,y,z,r,g,b …) */
  setFarLamps(cds) {
    const far = this._ensureFar();
    if (!far) return;
    let n = 0;
    for (const cd of cds) {
      const L = cd.lamps;
      if (!L) continue;
      for (let k = 0; k < L.length && n < far.cap; k += 6) {
        far.pos[n * 3] = L[k];
        far.pos[n * 3 + 1] = L[k + 1];
        far.pos[n * 3 + 2] = L[k + 2];
        far.col[n * 3] = L[k + 3];
        far.col[n * 3 + 1] = L[k + 4];
        far.col[n * 3 + 2] = L[k + 5];
        n++;
      }
    }
    far.count = n;
    const g = far.pts.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.setDrawRange(0, n);
  }

  // ---- per frame -----------------------------------------------------------------------------------------

  update(dt, loadedChunks) {
    const night = nightFactor();
    this.uNight.value = night;
    this.uTime.value = G.time ? G.time.now : 0;
    const ws = G.weather && Number.isFinite(G.weather.windSpeed) ? G.weather.windSpeed : 4;
    this.uWind.value = 0.35 + Math.min(1.6, ws / 8);
    const M = this.mats;
    M.sign.emissiveIntensity = 0.25 + night * 1.35;
    M.signB.emissiveIntensity = M.sign.emissiveIntensity;
    M.glow.opacity = Math.max(0, night * 0.95 - 0.08);
    const glowOn = M.glow.opacity > 0.01;
    if (this.far) {
      this.far.pts.visible = night > 0.05 && this.far.count > 0;
      const h = G.renderer && G.renderer.height ? G.renderer.height : 844;
      const fov = G.camera && G.camera.fov ? G.camera.fov : 70;
      this.far.pts.material.uniforms.uScale.value = h / (2 * Math.tan((fov * Math.PI) / 360));
    }
    // distance culling of the small / detail buckets
    const cam = G.camera;
    if (!cam || !loadedChunks) return;
    const cx = cam.position.x;
    const cz = cam.position.z;
    for (const cd of loadedChunks) {
      const ms = cd.meshes;
      if (!ms) continue;
      const dx = Math.max(cd.x0 - cx, 0, cx - cd.x1);
      const dz = Math.max(cd.z0 - cz, 0, cz - cd.z1);
      const d = Math.hypot(dx, dz);
      if (ms[B_SMALL]) ms[B_SMALL].visible = d < this.smallDist;
      if (ms[B_SIGN]) ms[B_SIGN].visible = d < this.detailDist;
      if (ms[B_GLASS]) ms[B_GLASS].visible = d < this.detailDist;
      if (ms[B_CLOTH]) ms[B_CLOTH].visible = d < this.smallDist;
      if (ms[B_GLOW]) ms[B_GLOW].visible = glowOn && !cd.lightsOff && d < this.detailDist + 60;
    }
  }

  /**
   * setChunkDark(meshes, dark) — power cut: lamp heads, sign / vending panels of a chunk go out
   * (material swap; the glow bucket is hidden by update() through `cd.lightsOff`).
   */
  setChunkDark(meshes, dark) {
    if (!meshes) return;
    const M = this.mats;
    for (let b = 0; b < meshes.length; b++) {
      const m = meshes[b];
      if (!m) continue;
      if (b === B_BIG || b === B_SMALL) m.material = dark ? M.paintDark : M.paint;
      else if (b === B_SIGN) m.material = dark ? M.signDark : M.sign;
    }
  }

  dispose() {
    if (this.pool) {
      for (const m of this.pool.meshes) {
        if (m.parent) m.parent.remove(m);
        m.dispose();
      }
      this.pool = null;
    }
    if (this.far) {
      if (this.far.pts.parent) this.far.pts.parent.remove(this.far.pts);
      this.far.pts.geometry.dispose();
      this.far.pts.material.dispose();
      this.far = null;
    }
  }
}

