// MUGEN CITY — hull / float buoyancy against the live water surface (module vspecial).
// Used by boat.js and the seaplane floats in plane.js; amphibious controllers may reuse it.
//
//   const hydro = new Hydro(vehicle, {points, waterline, zeta, reserve})
//   hydro.step(body, frame, dt)   per fixed tick: per-point spring (keel depth) + heave damping
//   hydro.wet (0..1 share of points in the water), hydro.sub (0..1 mean immersion),
//   hydro.level (water level at the hull centre, -Infinity on land), hydro.scale (buoyancy
//   multiplier: < 1 floods / sinks), hydro.slope (surface slope along the bow, + = rising ahead)
//
// Points are model-space positions at the waterline (model.buoyancyPoints). Each point carries
// a column from the keel: depth = surface − point + waterline, clamped to `reserve` × waterline,
// so the hull rests with its points on the surface and waves pitch / roll / heave it.

import * as THREE from 'three';
import { GRAV, clamp01, waterLevelAt, impulseAt } from './vs_common.js';

const _w = new THREE.Vector3();
const _pv = new THREE.Vector3();

export class Hydro {
  /**
   * @param {object} vehicle
   * @param {{points?:THREE.Vector3[], waterline?:number, zeta?:number, reserve?:number, lift?:number}} [opts]
   */
  constructor(vehicle, opts) {
    const o = opts || {};
    const def = vehicle.def;
    const model = vehicle.model;
    const d = def.dims;
    let pts = o.points || model.buoyancyPoints || (model.parts && model.parts.buoyancyPoints) || null;
    const wl = o.waterline > 0 ? o.waterline : model.waterline > 0 ? model.waterline : Math.max(0.15, d.height * 0.2);
    if (!pts || !pts.length) {
      // generic 3 × 2 grid at the waterline
      pts = [];
      const hx = d.width * 0.38;
      const hz = d.length * 0.36;
      for (let iz = -1; iz <= 1; iz++) for (let s = -1; s <= 1; s += 2) pts.push(new THREE.Vector3(s * hx, wl, iz * hz));
    }
    this.points = pts;
    this.n = pts.length;
    this.waterline = wl;
    this.reserve = o.reserve > 1 ? o.reserve : 3;
    this.dmax = wl * this.reserve;
    const m = def.mass;
    this.k = (m * GRAV * (o.lift > 0 ? o.lift : 1)) / (this.n * wl);
    const w0 = Math.sqrt(GRAV / wl);
    this.c = (2 * (o.zeta > 0 ? o.zeta : 0.4) * m * w0) / this.n;
    this.depth = new Float32Array(this.n);
    this.prevLvl = new Float32Array(this.n).fill(NaN);
    this.wet = 0;
    this.sub = 0;
    this.level = -Infinity;
    this.scale = 1;
    this.slope = 0;
    // bow / stern sample offsets for the surface slope
    let zMin = 0;
    let zMax = 0;
    for (let i = 0; i < pts.length; i++) {
      zMin = Math.min(zMin, pts[i].z);
      zMax = Math.max(zMax, pts[i].z);
    }
    this.zBow = zMax;
    this.zStern = zMin;
  }

  /** per fixed tick: buoyancy + heave damping impulses; updates wet / sub / level / slope */
  step(body, f, dt) {
    const pts = this.points;
    const k = this.k * this.scale;
    const c = this.c;
    const wl = this.waterline;
    const dmax = this.dmax;
    let wetN = 0;
    let sum = 0;
    for (let i = 0; i < this.n; i++) {
      const p = pts[i];
      f.point(p.x, p.y, p.z, _w);
      const lvl = waterLevelAt(_w.x, _w.z);
      const prev = this.prevLvl[i];
      if (!(lvl > -1e6)) {
        this.depth[i] = 0;
        this.prevLvl[i] = NaN;
        continue;
      }
      this.prevLvl[i] = lvl;
      // vertical speed of the surface under the point (waves + the hull running over them)
      let vs = prev === prev && dt > 0 ? (lvl - prev) / dt : 0;
      if (vs > 6) vs = 6;
      else if (vs < -6) vs = -6;
      let d = lvl - _w.y + wl;
      if (!(d > 0)) {
        this.depth[i] = 0;
        continue;
      }
      if (d > dmax) d = dmax;
      this.depth[i] = d;
      wetN++;
      sum += d;
      f.pointVel(_w, _pv);
      let fy = k * d - c * (_pv.y - vs) * Math.min(1, d / wl);
      if (fy < -k * d * 0.4) fy = -k * d * 0.4; // a little suction, never a glue
      impulseAt(body, 0, fy * dt, 0, _w);
    }
    this.wet = wetN / this.n;
    this.sub = clamp01(sum / (this.n * dmax));
    this.level = waterLevelAt(f.pos.x, f.pos.z);
    // surface slope along the heading (for planing hulls riding up a wave face)
    if (wetN > 0) {
      const ax = f.az.x;
      const az = f.az.z;
      const hl = Math.hypot(ax, az) || 1;
      const hb = waterLevelAt(f.pos.x + (ax / hl) * this.zBow, f.pos.z + (az / hl) * this.zBow);
      const hs = waterLevelAt(f.pos.x + (ax / hl) * this.zStern, f.pos.z + (az / hl) * this.zStern);
      const span = this.zBow - this.zStern;
      this.slope = hb > -1e6 && hs > -1e6 && span > 0.1 ? (hb - hs) / span : 0;
    } else this.slope = 0;
    return this.wet;
  }
}
