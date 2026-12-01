// MUGEN CITY — ocean surface (G.water). Basic foundation version: one large plane at sea level
// that follows the camera, with a scrolling normal map. The `render` module upgrades it (waves,
// reflections, lakes / rivers, underwater) behind the same API.
//
//   G.water.level                    sea level (CONFIG.SEA_LEVEL)
//   G.water.heightAt(x, z, t?)       water surface height at a point and game time (waves; flat for now)
//   G.water.normalAt(x, z, t?, out?) surface normal (straight up for now)
//   G.water.isUnderwater(pos)        true when the point is below the water surface of a water body
//   G.water.depthAt(x, z)            water depth (0 on dry land)
//   G.water.waveHeight               current wave amplitude in meters (0 for now)
//   G.water.cameraUnderwater         true while the rendering camera is submerged

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const SIZE = 19000;
/** world meters covered by one repeat of the normal map */
const TILE = 28;
const _pos = new THREE.Vector3();

export const water = registerSystem({
  name: 'water',
  order: 34,
  runWhenPaused: true,

  level: CONFIG.SEA_LEVEL,
  waveHeight: 0,
  cameraUnderwater: false,
  /** @type {THREE.Mesh} */
  mesh: null,

  init() {
    const base = G.textures.get('water_normal');
    let normalMap = null;
    if (base) {
      normalMap = base.clone();
      normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
      normalMap.repeat.set(SIZE / TILE, SIZE / TILE);
      normalMap.needsUpdate = true;
    }
    this._normalMap = normalMap;
    const mat = new THREE.MeshStandardMaterial({
      color: 0x16586f,
      roughness: 0.14,
      metalness: 0.05,
      normalMap,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      side: THREE.DoubleSide,
      envMapIntensity: 1.3,
    });
    if (normalMap) mat.normalScale.set(0.55, 0.55);
    mat.name = 'ocean';
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, 1, 1).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ocean';
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    mesh.receiveShadow = false;
    mesh.position.set(0, this.level, 0);
    this.mesh = mesh;
    G.scene.add(mesh);

    // follow the camera that is about to render, snapped to whole texture tiles (no swimming)
    G.renderer.addPassHook((ctx) => {
      if (ctx.scene !== G.scene) return;
      ctx.camera.getWorldPosition(_pos);
      mesh.position.set(Math.round(_pos.x / TILE) * TILE, this.level, Math.round(_pos.z / TILE) * TILE);
      mesh.updateMatrixWorld();
      const under = this.isUnderwater(_pos);
      if (under !== this.cameraUnderwater) {
        this.cameraUnderwater = under;
        G.renderer.post.set('underwater', under ? 1 : 0);
      }
    }, 'beforeScene');
  },

  update(dt) {
    const map = this._normalMap;
    if (!map || !(dt > 0)) return;
    const w = G.weather;
    const speed = 0.012 + (w && w.windSpeed ? w.windSpeed * 0.003 : 0);
    const dx = w && w.windDir ? w.windDir.x : 1;
    const dz = w && w.windDir ? w.windDir.z : 0;
    map.offset.x = (map.offset.x + dx * speed * dt) % 1;
    map.offset.y = (map.offset.y - dz * speed * dt) % 1;
  },

  /** heightAt(x, z, t?) → water surface height (sea level; waves are added by the render module). */
  // eslint-disable-next-line no-unused-vars
  heightAt(x, z, t) {
    return this.level;
  },

  /** normalAt(x, z, t?, out?) → unit surface normal (THREE.Vector3). */
  normalAt(x, z, t, out) {
    return (out || new THREE.Vector3()).set(0, 1, 0);
  },

  /** depthAt(x, z) → meters of water above the ground (0 on dry land). */
  depthAt(x, z) {
    const world = G.world;
    if (!world || !world.heightAt) return 0;
    const lvl = world.waterLevelAt ? world.waterLevelAt(x, z) : this.level;
    if (lvl === -Infinity) return 0;
    const d = lvl - world.heightAt(x, z);
    return d > 0 ? d : 0;
  },

  /** isUnderwater(pos) → true when a point {x, y, z} is below the surface of the sea / a lake. */
  isUnderwater(pos) {
    const world = G.world;
    const lvl = world && world.waterLevelAt ? world.waterLevelAt(pos.x, pos.z) : this.level;
    if (lvl === -Infinity) return false;
    return pos.y < lvl + this.waveHeight;
  },
});

export default water;
