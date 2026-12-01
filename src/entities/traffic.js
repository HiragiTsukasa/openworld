// MUGEN CITY — ambient traffic (G.traffic, ARCHITECTURE §15).
//
// FOUNDATION STUB — to be replaced by the `traffic` module (keep the API). No ambient traffic
// is generated yet: `setDensity` stores the value and `spawn` puts ONE AI-driven vehicle on the
// road for tests and scripted scenes (it is tracked in `list` and cleaned up when destroyed).
//
//   G.traffic.setDensity(0..1), G.traffic.density, G.traffic.list (vehicles owned by traffic)
//   G.traffic.spawn(id, {pos, yaw, mode='cruise', ...aiDriver opts}) → Vehicle | null
//   G.traffic.remove(vehicle), G.traffic.clear()

import { G, registerSystem } from '../core/game.js';

const list = [];

export const traffic = registerSystem({
  name: 'traffic',
  order: 72,
  stub: true,

  /** vehicles owned by the traffic system */
  list,
  /** requested ambient density 0..1 */
  density: 1,
  /** parked cars owned by the traffic system (none in the stub) */
  parked: [],

  /** setDensity(0..1) — ambient traffic density. */
  setDensity(d) {
    this.density = Math.max(0, Math.min(1, Number(d) || 0));
  },

  /**
   * spawn(id, {pos, yaw, color, mode, target, speedFactor, aggression}) → Vehicle with an AI
   * driver attached (`vehicle.ai`), or null when vehicles are unavailable.
   */
  spawn(id, opts) {
    if (!G.vehicles) return null;
    const o = opts || {};
    const v = G.vehicles.spawn(id || 'sedan', o);
    if (!v) return null;
    if (G.aiDrivers) v.ai = G.aiDrivers.attach(v, { mode: o.mode || 'cruise', target: o.target, speedFactor: o.speedFactor, aggression: o.aggression });
    list.push(v);
    return v;
  },

  /** remove(vehicle) — despawns a traffic vehicle. */
  remove(v) {
    const i = list.indexOf(v);
    if (i < 0) return;
    list.splice(i, 1);
    if (v.ai && v.ai.detach) v.ai.detach();
    v.ai = null;
    if (G.vehicles) G.vehicles.despawn(v);
  },

  /** clear() — removes every traffic vehicle. */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) this.remove(list[i]);
  },

  update() {
    // forget vehicles that were despawned / stolen by the player
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (v.alive === false || (G.player && v.driver === G.player)) {
        list.splice(i, 1);
        if (v.ai && v.ai.detach) v.ai.detach();
        v.ai = null;
      }
    }
  },
});

export default traffic;
