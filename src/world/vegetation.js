// MUGEN CITY — trees, bushes, grass, rocks (G.vegetation).
//
// FOUNDATION STUB — to be replaced by the `props` module. Instanced vegetation per chunk by biome (`G.world.biomeAt`), tree trunk colliders.
// The chunk provider is registered only when the chunk system exists
// (`G.chunks.registerProvider`); it creates nothing, so chunks stream exactly as before.
//
// Provider contract (ARCHITECTURE §8.4): `*setLOD(chunk, lod, prevLod)` builds / replaces /
// disposes this module's content of a chunk (lod 0 | 1 | 2, -1 = unload; a generator —
// `yield` every ~0.5 ms of work), `setPhysics(chunk, active)` creates / removes its static
// colliders. Keep per-chunk state in `chunk.data.vegetation`, add meshes to `chunk.group`
// (world coordinates), be deterministic for `chunk.seed`.

import { G, registerSystem } from '../core/game.js';

export const vegetation = registerSystem({
  name: 'vegetation',
  order: 54,
  stub: true,

  /** the chunk provider (registered with G.chunks when it exists) */
  provider: {
    name: 'vegetation',
    order: 54,
    *setLOD(chunk, lod) {
      if (lod < 0 && chunk && chunk.data) delete chunk.data.vegetation;
    },
    setPhysics() {},
  },

  /** density multiplier 0..1 (stored; the stub plants nothing) */
  density: 1,

  /** setDensity(0..1) */
  setDensity(d) {
    this.density = Math.max(0, Math.min(1, Number(d) || 0));
  },

  init() {
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
  },
});

export default vegetation;
