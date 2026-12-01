// MUGEN CITY — enterable shop interiors (G.interiors).
//
// FOUNDATION STUB — to be replaced by the `landmarks` module. Seamless interiors of shops / safehouses (doors, counters, clerks, shop triggers).
// The chunk provider is registered only when the chunk system exists
// (`G.chunks.registerProvider`); it creates nothing, so chunks stream exactly as before.
//
// Provider contract (ARCHITECTURE §8.4): `*setLOD(chunk, lod, prevLod)` builds / replaces /
// disposes this module's content of a chunk (lod 0 | 1 | 2, -1 = unload; a generator —
// `yield` every ~0.5 ms of work), `setPhysics(chunk, active)` creates / removes its static
// colliders. Keep per-chunk state in `chunk.data.interiors`, add meshes to `chunk.group`
// (world coordinates), be deterministic for `chunk.seed`.

import { G, registerSystem } from '../core/game.js';

export const interiors = registerSystem({
  name: 'interiors',
  order: 58,
  stub: true,

  /** the chunk provider (registered with G.chunks when it exists) */
  provider: {
    name: 'interiors',
    order: 58,
    *setLOD(chunk, lod) {
      if (lod < 0 && chunk && chunk.data) delete chunk.data.interiors;
    },
    setPhysics() {},
  },

  /** the interior the player is inside of, or null */
  current: null,

  /** inside(pos) → interior {poi, type, ...} containing a position, or null. */
  inside() {
    return null;
  },

  init() {
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
  },
});

export default interiors;
