// MUGEN CITY — unique POI structures (G.landmarks).
//
// FOUNDATION STUB — to be replaced by the `landmarks` module. Airport, port, shrine, ferris wheel, bridges, towers ... built from `G.world.pois`.
// The chunk provider is registered only when the chunk system exists
// (`G.chunks.registerProvider`); it creates nothing, so chunks stream exactly as before.
//
// Provider contract (ARCHITECTURE §8.4): `*setLOD(chunk, lod, prevLod)` builds / replaces /
// disposes this module's content of a chunk (lod 0 | 1 | 2, -1 = unload; a generator —
// `yield` every ~0.5 ms of work), `setPhysics(chunk, active)` creates / removes its static
// colliders. Keep per-chunk state in `chunk.data.landmarks`, add meshes to `chunk.group`
// (world coordinates), be deterministic for `chunk.seed`.

import { G, registerSystem } from '../core/game.js';

export const landmarks = registerSystem({
  name: 'landmarks',
  order: 56,
  stub: true,

  /** the chunk provider (registered with G.chunks when it exists) */
  provider: {
    name: 'landmarks',
    order: 56,
    *setLOD(chunk, lod) {
      if (lod < 0 && chunk && chunk.data) delete chunk.data.landmarks;
    },
    setPhysics() {},
  },

  /** built landmark instances by POI id (none in the stub) */
  built: new Map(),

  /** get(poiId) → landmark instance {poi, group, ...} or null. */
  get() {
    return null;
  },

  init() {
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
  },
});

export default landmarks;
