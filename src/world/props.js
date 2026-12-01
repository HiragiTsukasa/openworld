// MUGEN CITY — street furniture / props (G.props).
//
// FOUNDATION STUB — to be replaced by the `props` module. Static instanced props that turn into dynamic bodies on impact (`prop:break`).
// The chunk provider is registered only when the chunk system exists
// (`G.chunks.registerProvider`); it creates nothing, so chunks stream exactly as before.
//
// Provider contract (ARCHITECTURE §8.4): `*setLOD(chunk, lod, prevLod)` builds / replaces /
// disposes this module's content of a chunk (lod 0 | 1 | 2, -1 = unload; a generator —
// `yield` every ~0.5 ms of work), `setPhysics(chunk, active)` creates / removes its static
// colliders. Keep per-chunk state in `chunk.data.props`, add meshes to `chunk.group`
// (world coordinates), be deterministic for `chunk.seed`.

import { G, registerSystem } from '../core/game.js';

export const props = registerSystem({
  name: 'props',
  order: 52,
  stub: true,

  /** the chunk provider (registered with G.chunks when it exists) */
  provider: {
    name: 'props',
    order: 52,
    *setLOD(chunk, lod) {
      if (lod < 0 && chunk && chunk.data) delete chunk.data.props;
    },
    setPhysics() {},
  },

  /** prop kinds the module can place (none in the stub) */
  kinds: [],
  /** dynamic (knocked over) props currently simulated */
  active: [],

  /** spawn(kind, {pos, yaw}) → prop entity, or null (the stub has no props). */
  spawn() {
    return null;
  },

  init() {
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
  },
});

export default props;
