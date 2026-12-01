// MUGEN CITY — procedural buildings (G.buildings).
//
// FOUNDATION STUB — to be replaced by the `buildings` module. Buildings (LOD, skyline, colliders) generated per chunk from `G.world.lotsInChunk`.
// The chunk provider is registered only when the chunk system exists
// (`G.chunks.registerProvider`); it creates nothing, so chunks stream exactly as before.
//
// Provider contract (ARCHITECTURE §8.4): `*setLOD(chunk, lod, prevLod)` builds / replaces /
// disposes this module's content of a chunk (lod 0 | 1 | 2, -1 = unload; a generator —
// `yield` every ~0.5 ms of work), `setPhysics(chunk, active)` creates / removes its static
// colliders. Keep per-chunk state in `chunk.data.buildings`, add meshes to `chunk.group`
// (world coordinates), be deterministic for `chunk.seed`.

import { G, registerSystem } from '../core/game.js';

export const buildings = registerSystem({
  name: 'buildings',
  order: 50,
  stub: true,

  /** the chunk provider (registered with G.chunks when it exists) */
  provider: {
    name: 'buildings',
    order: 50,
    *setLOD(chunk, lod) {
      if (lod < 0 && chunk && chunk.data) delete chunk.data.buildings;
    },
    setPhysics() {},
  },

  /** number of buildings currently built (none in the stub) */
  count: 0,

  /** at(x, z) → the building {lot, height, kind, ...} covering a point, or null. */
  at() {
    return null;
  },

  init() {
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
  },
});

export default buildings;
