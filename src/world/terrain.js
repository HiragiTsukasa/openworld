// MUGEN CITY — terrain chunk provider (G.terrain): ground meshes with three LODs and Rapier
// heightfield colliders inside the physics radius.
//
//   LOD 0   4 m lattice (exactly the lattice of G.world.heightAt and of the heightfield collider),
//           texture splat (grass / sand / rock / dirt / concrete) fading to flat colours with distance
//   LOD 1   16 m lattice, vertex colours
//   LOD 2   32 m lattice (sampled analytically, no height tile), vertex colours
//
// Every mesh carries a skirt so neighbouring chunks of different LOD never show cracks. Chunks
// that lie completely in deep water get no mesh (the ocean plane hides the sea floor).
//
// Other providers that must sit on the *visible* ground of a coarse LOD (far road ribbons ...)
// use `G.terrain.lodHeight(x, z, lod)`.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const CHUNK = CONFIG.CHUNK;
const HALF = CONFIG.WORLD_HALF;
/** lattice spacing per LOD (meters) */
const LOD_STEP = [4, 16, 32];
/** skirt depth per LOD (meters) */
const SKIRT = [1.5, 9, 22];
const TILE_VERTS = CHUNK / 4 + 1;
/** chunks whose ground is everywhere below this height are not drawn */
const DEEP = -40;
const UV_SCALE = 0.16;

const _cover = new Float32Array(5);
/** linear average colours of the splat textures: grass, sand, rock, dirt, concrete */
const avg = [new THREE.Color(0x4c7a30), new THREE.Color(0xd6c296), new THREE.Color(0x7a7772), new THREE.Color(0x6b553f), new THREE.Color(0x989790)];
let matSplat = null;
let matFlat = null;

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

function createMaterials() {
  const T = G.textures;
  const keys = ['grass', 'sand', 'rock', 'dirt', 'concrete'];
  const maps = keys.map((k) => T.get(k));
  for (let i = 0; i < keys.length; i++) if (maps[i] && maps[i].image) averageColor(maps[i], avg[i]);

  matFlat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  matFlat.name = 'terrain_far';

  matSplat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  matSplat.name = 'terrain';
  matSplat.onBeforeCompile = (shader) => {
    shader.uniforms.tGround = { value: maps };
    shader.uniforms.uAvg = { value: avg };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 cover;\nvarying vec4 vCover;\nvarying vec2 vGroundUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCover = cover;\nvGroundUv = (modelMatrix * vec4(position, 1.0)).xz * ' + UV_SCALE.toFixed(3) + ';');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tGround[5];\nuniform vec3 uAvg[5];\nvarying vec4 vCover;\nvarying vec2 vGroundUv;')
      .replace(
        '#include <map_fragment>',
        [
          'float wGrass = clamp(1.0 - vCover.x - vCover.y - vCover.z - vCover.w, 0.0, 1.0);',
          'vec3 gAvg = uAvg[0] * wGrass + uAvg[1] * vCover.x + uAvg[2] * vCover.y + uAvg[3] * vCover.z + uAvg[4] * vCover.w;',
          'vec3 gDet = texture2D(tGround[0], vGroundUv).rgb * wGrass + texture2D(tGround[1], vGroundUv).rgb * vCover.x',
          '  + texture2D(tGround[2], vGroundUv * 0.5).rgb * vCover.y + texture2D(tGround[3], vGroundUv).rgb * vCover.z',
          '  + texture2D(tGround[4], vGroundUv * 0.5).rgb * vCover.w;',
          'diffuseColor.rgb *= mix(gDet, gAvg, smoothstep(45.0, 200.0, length(vViewPosition)));',
        ].join('\n')
      );
  };
  matSplat.customProgramCacheKey = () => 'mugen-terrain-splat';
}

/** final cover weights at a point: natural ground cover with lot overrides (park, plaza ...) */
function coverAt(world, x, z, h) {
  world.groundCover(x, z, h, _cover);
  if (h >= 0) {
    const lot = world.lotAt(x, z);
    if (lot) {
      const zone = lot.zone;
      if (zone === 'park') {
        _cover[0] = _cover[1] = _cover[2] = _cover[3] = 0;
      } else if (zone === 'plaza' || zone === 'parking') {
        _cover[0] = _cover[1] = _cover[2] = 0;
        _cover[3] = 1;
      } else if (zone === 'farm') {
        _cover[0] = _cover[1] = _cover[3] = 0;
        _cover[2] = 1;
      }
    }
  }
  return _cover;
}

function* buildMesh(chunk, lod) {
  const world = G.world;
  const x0 = chunk.x0;
  const z0 = chunk.z0;

  // quick reject: deep water everywhere (corners + centre are ≥ 430 m offshore)
  if (
    world.sampleHeight(x0, z0) <= DEEP && world.sampleHeight(x0 + CHUNK, z0) <= DEEP &&
    world.sampleHeight(x0, z0 + CHUNK) <= DEEP && world.sampleHeight(x0 + CHUNK, z0 + CHUNK) <= DEEP &&
    world.sampleHeight(x0 + CHUNK * 0.5, z0 + CHUNK * 0.5) <= DEEP
  ) {
    return null;
  }

  let tile = null;
  if (lod < 2) {
    tile = yield* world.heightTileJob(chunk.cx, chunk.cz);
    yield;
  }
  let step = LOD_STEP[lod];
  if (lod === 0) {
    // perfectly flat chunks (city plateau) do not need the full lattice
    let flat = true;
    const h0 = tile[0];
    for (let i = 1; i < tile.length; i++) {
      if (tile[i] !== h0) {
        flat = false;
        break;
      }
    }
    if (flat) step = 16;
  }
  const n = CHUNK / step;
  const nv = n + 1;
  const np = nv + 2;
  const stride = step / 4;

  // padded height grid (one extra ring for normals)
  const H = new Float32Array(np * np);
  for (let j = 0; j < np; j++) {
    const iz = j - 1;
    const z = z0 + iz * step;
    for (let i = 0; i < np; i++) {
      const ix = i - 1;
      if (tile && ix >= 0 && ix <= n && iz >= 0 && iz <= n) H[j * np + i] = tile[iz * stride * TILE_VERTS + ix * stride];
      else H[j * np + i] = world.sampleHeight(x0 + ix * step, z);
    }
    if ((j & 15) === 15) yield;
  }
  yield;

  const border = 4 * n;
  const total = nv * nv + border;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const cov = lod === 0 ? new Uint8Array(total * 4) : null;
  const inv2 = 1 / (2 * step);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let iz = 0; iz < nv; iz++) {
    const lz = iz * step;
    for (let ix = 0; ix < nv; ix++) {
      const p = (iz + 1) * np + ix + 1;
      const h = H[p];
      const v = iz * nv + ix;
      pos[v * 3] = ix * step;
      pos[v * 3 + 1] = h;
      pos[v * 3 + 2] = lz;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      const nx = (H[p - 1] - H[p + 1]) * inv2;
      const nz = (H[p - np] - H[p + np]) * inv2;
      const nl = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      nor[v * 3] = nx * nl;
      nor[v * 3 + 1] = nl;
      nor[v * 3 + 2] = nz * nl;
      const c = coverAt(world, x0 + ix * step, z0 + lz, h);
      const tint = c[4];
      if (cov) {
        cov[v * 4] = Math.round(c[0] * 255);
        cov[v * 4 + 1] = Math.round(c[1] * 255);
        cov[v * 4 + 2] = Math.round(c[2] * 255);
        cov[v * 4 + 3] = Math.round(c[3] * 255);
        col[v * 3] = col[v * 3 + 1] = col[v * 3 + 2] = tint;
      } else {
        const wg = Math.max(0, 1 - c[0] - c[1] - c[2] - c[3]);
        col[v * 3] = tint * (avg[0].r * wg + avg[1].r * c[0] + avg[2].r * c[1] + avg[3].r * c[2] + avg[4].r * c[3]);
        col[v * 3 + 1] = tint * (avg[0].g * wg + avg[1].g * c[0] + avg[2].g * c[1] + avg[3].g * c[2] + avg[4].g * c[3]);
        col[v * 3 + 2] = tint * (avg[0].b * wg + avg[1].b * c[0] + avg[2].b * c[1] + avg[3].b * c[2] + avg[4].b * c[3]);
      }
    }
    if ((iz & 7) === 7) yield;
  }

  const index = new (total > 65535 ? Uint32Array : Uint16Array)(n * n * 6 + border * 12);
  let k = 0;
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iz * nv + ix;
      const b = a + nv;
      // split along the (x1, z0) – (x0, z1) diagonal, like G.world.heightAt and Rapier
      index[k++] = a;
      index[k++] = b;
      index[k++] = a + 1;
      index[k++] = a + 1;
      index[k++] = b;
      index[k++] = b + 1;
    }
  }
  // skirt: walk the border once, duplicate each border vertex lowered by the skirt depth
  const depth = SKIRT[lod];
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
    nor[d * 3] = nor[s * 3];
    nor[d * 3 + 1] = nor[s * 3 + 1];
    nor[d * 3 + 2] = nor[s * 3 + 2];
    col[d * 3] = col[s * 3];
    col[d * 3 + 1] = col[s * 3 + 1];
    col[d * 3 + 2] = col[s * 3 + 2];
    if (cov) {
      cov[d * 4] = cov[s * 4];
      cov[d * 4 + 1] = cov[s * 4 + 1];
      cov[d * 4 + 2] = cov[s * 4 + 2];
      cov[d * 4 + 3] = cov[s * 4 + 3];
    }
  }
  for (let i = 0; i < border; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % border];
    const c = base + i;
    const d = base + ((i + 1) % border);
    // both windings: visible from either side
    index[k++] = a; index[k++] = b; index[k++] = c;
    index[k++] = b; index[k++] = d; index[k++] = c;
    index[k++] = a; index[k++] = c; index[k++] = b;
    index[k++] = b; index[k++] = c; index[k++] = d;
  }
  yield;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (cov) geo.setAttribute('cover', new THREE.BufferAttribute(cov, 4, true));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const cy = (minY - depth + maxY) * 0.5;
  const ry = (maxY - minY + depth) * 0.5;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK * 0.5, cy, CHUNK * 0.5), Math.sqrt(CHUNK * CHUNK * 0.5 + ry * ry));
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, minY - depth, 0), new THREE.Vector3(CHUNK, maxY, CHUNK));

  const mesh = new THREE.Mesh(geo, lod === 0 ? matSplat : matFlat);
  mesh.name = 'terrain';
  mesh.position.set(x0, 0, z0);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.receiveShadow = lod < 2;
  mesh.castShadow = false;
  return mesh;
}

function dropMesh(chunk, d) {
  if (!d.mesh) return;
  chunk.group.remove(d.mesh);
  d.mesh.geometry.dispose();
  d.mesh = null;
}

export const terrain = registerSystem({
  name: 'terrain',
  order: 46,

  /** lattice spacing of the terrain mesh per LOD (meters) */
  lodStep: LOD_STEP,

  init() {
    createMaterials();
    this.material = matSplat;
    this.materialFar = matFlat;
    G.chunks.registerProvider({
      name: 'terrain',
      order: 46,
      *setLOD(chunk, lod) {
        let d = chunk.data.terrain;
        if (!d) d = chunk.data.terrain = { mesh: null, collider: null };
        if (lod < 0) {
          dropMesh(chunk, d);
          return;
        }
        const mesh = yield* buildMesh(chunk, lod);
        dropMesh(chunk, d);
        d.mesh = mesh;
        if (mesh) chunk.group.add(mesh);
      },
      setPhysics(chunk, active) {
        let d = chunk.data.terrain;
        if (!d) d = chunk.data.terrain = { mesh: null, collider: null };
        if (d.collider) {
          G.physics.remove(d.collider);
          d.collider = null;
        }
        if (!active) return;
        const RAPIER = G.physics.RAPIER;
        const tile = G.world.heightTile(chunk.cx, chunk.cz);
        const nv = TILE_VERTS;
        // Rapier: column-major matrix, rows along z, columns along x
        const heights = new Float32Array(nv * nv);
        for (let ix = 0; ix < nv; ix++) for (let iz = 0; iz < nv; iz++) heights[ix * nv + iz] = tile[iz * nv + ix];
        const desc = RAPIER.ColliderDesc.heightfield(nv - 1, nv - 1, heights, { x: CHUNK, y: 1, z: CHUNK }).setFriction(0.9);
        d.collider = G.physics.addStatic(desc, { pos: { x: chunk.centerX, y: 0, z: chunk.centerZ }, groups: 'TERRAIN' });
      },
    });
  },

  /**
   * lodHeight(x, z, lod) → height of the *visible* terrain mesh of a LOD at a point (LOD 0 is
   * G.world.heightAt; coarser LODs interpolate their 16 m / 32 m lattice with the same
   * triangulation as the mesh). Lets far-LOD geometry of other providers hug the coarse ground.
   */
  lodHeight(x, z, lod) {
    const world = G.world;
    if (!(lod > 0)) return world.heightAt(x, z);
    const step = LOD_STEP[lod > 2 ? 2 : lod];
    const gx = (x + HALF) / step;
    const gz = (z + HALF) / step;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const wx = ix * step - HALF;
    const wz = iz * step - HALF;
    const hx1 = world.sampleHeight(wx + step, wz);
    const hz1 = world.sampleHeight(wx, wz + step);
    if (fx + fz <= 1) {
      const h00 = world.sampleHeight(wx, wz);
      return h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
    }
    const h11 = world.sampleHeight(wx + step, wz + step);
    return h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
  },
});

export default terrain;
