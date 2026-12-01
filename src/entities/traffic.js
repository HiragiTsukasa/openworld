// MUGEN CITY — ambient traffic (G.traffic, ARCHITECTURE §15).
//
// FOUNDATION STUB — to be replaced by the `traffic` module (keep the API). No ambient traffic
// is generated yet: `setDensity` stores the value and `spawn` puts ONE AI-driven vehicle on the
// road for tests and scripted scenes (it is tracked in `list` and cleaned up when destroyed).
//
//   G.traffic.setDensity(0..1), G.traffic.density, G.traffic.list (vehicles owned by traffic)
//   G.traffic.spawn(id, {pos, yaw, mode='cruise', ...aiDriver opts}) → Vehicle | null
//   G.traffic.remove(vehicle), G.traffic.clear()
//   G.traffic.spawnStarter() → Vehicle | null, G.traffic.starter
//
// The one piece of "ambient" content: a starter car parked next to `G.world.spawnPoint` (first
// safehouse; a roadside bay within 25 m, else pulled over on the nearest lane) — spawned for
// every new game and at every real boot, so the player always has something to drive before the
// real traffic module exists.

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

  /** the starter car next to the spawn point (or null) */
  starter: null,

  /**
   * spawnStarter(id='compact') → Vehicle | null. Parks a car in a roadside bay within 25 m of
   * the world spawn point, else at the curb of the nearest lane. Replaces an earlier starter car
   * unless somebody sits in it.
   */
  spawnStarter(id) {
    const world = G.world;
    const roads = G.roads;
    if (!G.vehicles || !world || !world.spawnPoint || !Number.isFinite(world.spawnPoint.x)) return null;
    const old = this.starter;
    if (old && old.alive !== false) {
      if (old.driver || (old.passengers && old.passengers.length)) return old;
      G.vehicles.despawn(old);
    }
    this.starter = null;
    const sp = world.spawnPoint;
    let x = NaN;
    let z = NaN;
    let yaw = sp.yaw || 0;
    if (roads && roads.parkingSpots) {
      const cx = Math.floor((sp.x + 8192) / 256);
      const cz = Math.floor((sp.z + 8192) / 256);
      let best = 25;
      for (let ix = cx - 1; ix <= cx + 1; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          const spots = roads.parkingSpots(ix, iz);
          for (let i = 0; spots && i < spots.length; i++) {
            const s = spots[i];
            const d = Math.hypot(s.x - sp.x, s.z - sp.z);
            if (d < 4 || d >= best) continue;
            best = d;
            x = s.x;
            z = s.z;
            yaw = s.yaw;
          }
        }
      }
    }
    if (!Number.isFinite(x) && roads && roads.nearestLane && roads.lanePoint) {
      const r = roads.nearestLane(sp.x, sp.z, 120);
      if (r && r.lane) {
        const lp = roads.lanePoint(r.lane, r.s, {});
        if (lp && Number.isFinite(lp.x)) {
          // a few meters down the road, pulled over to the curb (left-hand traffic: the curb is
          // on the left of the driving direction, left = (dz, -dx))
          const defs = G.vehicles.defs;
          const def = defs && defs[id || 'compact'];
          const len = def && def.dims ? def.dims.length : 4;
          // just past the spawn point: in view of the start camera, out of the player's way
          const ahead = Math.min(len * 0.5 + 1.3, Math.max(0, (r.lane.length || 0) - r.s - 3));
          const side = Math.max(0, ((r.lane.width || 3.5) - 2.1) * 0.5);
          x = lp.x + lp.dx * ahead + lp.dz * side;
          z = lp.z + lp.dz * ahead - lp.dx * side;
          yaw = Math.atan2(lp.dx, lp.dz);
        }
      }
    }
    if (!Number.isFinite(x)) return null;
    const v = G.vehicles.spawn(id || 'compact', { pos: { x, z }, yaw, color: 0x2f7fd8, parked: true });
    this.starter = v || null;
    return this.starter;
  },

  init() {
    G.events.on('game:new', () => this.spawnStarter());
    // tests start from an empty street; they get the starter car through `game:new`
    G.events.on('game:start', () => {
      if (!G.flags.test) this.spawnStarter();
    });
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
    if (this.starter && this.starter.alive === false) this.starter = null;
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
