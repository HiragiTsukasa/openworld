// MUGEN CITY — reusable AI driver (G.aiDrivers, ARCHITECTURE §15).
//
// FOUNDATION STUB — to be replaced by the `traffic` module (keep the API).
//
//   G.aiDrivers.attach(vehicle, {mode, target, speedFactor=1, aggression=0.3}) → driver
//   driver: {vehicle, mode, target, speedFactor, aggression, setMode(mode, target?), setTarget(t), detach()}
//   modes: 'cruise' | 'flee' | 'pursue' | 'goto' | 'park' | 'race' | 'ram' | 'escort'
//
// Minimal steering for ground vehicles: 'goto' / 'pursue' / 'ram' / 'escort' / 'race' head
// straight for the target (entity with `pos`, or {x, z}), 'flee' drives away from it, 'cruise'
// follows the nearest lane when `G.roads` is available (else straight ahead), 'park' brakes.
// A driver only writes `vehicle.setControls(...)` — it never touches the body, so every class
// controller works with it. While a character sits in the driver seat the AI stays passive
// unless `force` was set.

import { G, registerSystem } from '../core/game.js';

const MODES = ['cruise', 'flee', 'pursue', 'goto', 'park', 'race', 'ram', 'escort'];
const drivers = [];
const controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const lanePt = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const warned = new Set();

function steerTowards(v, tx, tz, wantSpeed, stopDist) {
  const dx = tx - v.pos.x;
  const dz = tz - v.pos.z;
  const dist = Math.hypot(dx, dz);
  let d = Math.atan2(dx, dz) - v.yaw;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  // + input = right = clockwise seen from above = decreasing yaw
  controls.steer = Math.max(-1, Math.min(1, -d * 1.6));
  let target = wantSpeed * (1 - Math.min(0.65, Math.abs(d) * 0.6));
  if (stopDist > 0 && dist < stopDist * 3) target = Math.min(target, Math.max(0, (dist - stopDist) * 1.2));
  const err = target - v.speed;
  controls.throttle = err > 0.5 ? Math.min(1, err * 0.25 + 0.15) : 0;
  controls.brake = err < -1.5 || target === 0 ? Math.min(1, -err * 0.3 + (target === 0 ? 0.6 : 0)) : 0;
  controls.handbrake = false;
  return dist;
}

function tick(d) {
  const v = d.vehicle;
  if (!v || v.alive === false || !v.body) {
    d.detach();
    return;
  }
  if (v.mode !== 'physics' || v.wrecked) return;
  if (v.driver && !d.force && v.driver.type === 'player') {
    v.autoReverse = true; // the player took the wheel
    return;
  }
  v.autoReverse = false;
  const t = d.target;
  const tp = t ? t.pos || t : null;
  const cruise = Math.min(v.def.maxSpeed * 0.45, 14) * d.speedFactor;
  const fast = v.def.maxSpeed * (0.6 + 0.35 * d.aggression) * d.speedFactor;
  controls.throttle = controls.brake = controls.steer = 0;
  controls.handbrake = false;
  switch (d.mode) {
    case 'goto':
      if (!tp) controls.brake = 1;
      else if (steerTowards(v, tp.x, tp.z, cruise, 4) < 5 && Math.abs(v.speed) < 1) d.arrived = true;
      break;
    case 'escort':
      if (!tp) controls.brake = 1;
      else steerTowards(v, tp.x, tp.z, fast, 9);
      break;
    case 'pursue':
    case 'race':
      if (!tp) controls.brake = 1;
      else steerTowards(v, tp.x, tp.z, fast, d.mode === 'pursue' ? 5 : 0);
      break;
    case 'ram':
      if (!tp) controls.brake = 1;
      else steerTowards(v, tp.x, tp.z, fast, 0);
      break;
    case 'flee':
      if (tp) steerTowards(v, v.pos.x * 2 - tp.x, v.pos.z * 2 - tp.z, fast, 0);
      else steerTowards(v, v.pos.x + Math.sin(v.yaw) * 30, v.pos.z + Math.cos(v.yaw) * 30, fast, 0);
      break;
    case 'park':
      controls.brake = 1;
      controls.handbrake = Math.abs(v.speed) < 1;
      break;
    default: {
      // cruise: aim at a point a few meters down the nearest lane
      const roads = G.roads;
      let done = false;
      if (roads && roads.nearestLane && roads.lanePoint) {
        const r = roads.nearestLane(v.pos.x, v.pos.z, 30);
        if (r && r.lane) {
          const look = 8 + Math.abs(v.speed) * 0.8;
          const p = roads.lanePoint(r.lane, Math.min((r.lane.length || 0) - 0.01, (r.s || 0) + look), lanePt);
          if (p && Number.isFinite(p.x)) {
            const limit = r.lane.speedLimit > 0 ? r.lane.speedLimit : cruise;
            steerTowards(v, p.x, p.z, Math.min(limit, v.def.maxSpeed * 0.8) * d.speedFactor, 0);
            done = true;
          }
        }
      }
      if (!done) steerTowards(v, v.pos.x + Math.sin(v.yaw) * 30, v.pos.z + Math.cos(v.yaw) * 30, cruise, 0);
    }
  }
  v.setControls(controls);
}

export const aiDrivers = registerSystem({
  name: 'aiDrivers',
  order: 73,
  stub: true,

  /** every active driver */
  list: drivers,
  modes: MODES,

  /**
   * attach(vehicle, {mode='cruise', target, speedFactor=1, aggression=0.3, force}) → driver
   * {vehicle, mode, target, speedFactor, aggression, arrived, setMode(mode, target?),
   * setTarget(target), detach()}. A vehicle has at most one driver (re-attaching replaces it).
   */
  attach(vehicle, opts) {
    const o = opts || {};
    for (let i = drivers.length - 1; i >= 0; i--) if (drivers[i].vehicle === vehicle) drivers[i].detach();
    const d = {
      vehicle,
      mode: 'cruise',
      target: o.target || null,
      speedFactor: o.speedFactor > 0 ? o.speedFactor : 1,
      aggression: o.aggression >= 0 ? Math.min(1, o.aggression) : 0.3,
      force: !!o.force,
      /** set once a 'goto' driver reached its target */
      arrived: false,
      active: true,
      setMode(mode, target) {
        if (MODES.indexOf(mode) < 0) {
          if (!warned.has(mode)) {
            warned.add(mode);
            console.warn('[MUGEN] aiDrivers: unknown mode "' + mode + '" (cruise used)');
          }
          mode = 'cruise';
        }
        d.mode = mode;
        d.arrived = false;
        if (target !== undefined) d.target = target;
      },
      setTarget(target) {
        d.target = target || null;
        d.arrived = false;
      },
      detach() {
        if (!d.active) return;
        d.active = false;
        const i = drivers.indexOf(d);
        if (i >= 0) drivers.splice(i, 1);
        const v = d.vehicle;
        if (v && v.alive !== false && v.clearControls) {
          v.autoReverse = true;
          if (!(v.driver && v.driver.type === 'player')) v.clearControls();
        }
      },
    };
    d.setMode(o.mode || 'cruise');
    if (vehicle) drivers.push(d);
    else d.active = false;
    return d;
  },

  /** of(vehicle) → the driver attached to a vehicle, or null. */
  of(vehicle) {
    for (let i = 0; i < drivers.length; i++) if (drivers[i].vehicle === vehicle) return drivers[i];
    return null;
  },

  fixedUpdate() {
    for (let i = drivers.length - 1; i >= 0; i--) tick(drivers[i]);
  },
});

export default aiDrivers;
