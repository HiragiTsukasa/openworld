// MUGEN CITY — transit: sea traffic (G.transit.sea).
//
// * Boat lanes: closed loops over open, deep water off the docks / marinas / piers (validated
//   for depth and clearance under piers and bridges, so boats never beach). Fishing boats off
//   the fishing harbour, yachts and speedboats off the port marina, jet skis off the beach.
//   Boats are simulated abstractly everywhere (nav lights at night); near the player they are
//   REAL G.vehicles with a skipper: rail mode at the waterline far away, physics + a small
//   autopilot (setControls) when vphys promotes them — stealable, sinkable, destructible.
// * Ferry フェリーむげん: double-ended car ferry on a water-grid A* route between two docks
//   (own model, kinematic body: walk on it, drive on it — parked vehicles on the car deck are
//   carried). Docks for 40 s with the ramps down; 「フェリーに乗る ¥300」 at the dock / 「フェリー
//   を降りる」 on board. Nav lights, deck lights, horn, engine sound.
//
// API: enabled, lanes, boats, ferry, setEnabled(on), build(sync), stats(), board(), alight().
// Events: ferry:depart {from, to}, ferry:arrive {berth}, ferry:board, sea:boatTaken {vehicle}.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { Path3, fillet, resample, NavLights, camDist2, quatYPR } from './trf_tutil.js';
import { createFerry, disposeFerryKit, FERRY } from './trf_sea_model.js';
import { seatOccupant, presetFor, despawnOccupant } from './trf_occupants.js';

const CELL = 40;
const LANE_NEAR = 1500;
const LANE_FAR = 1900;
const FERRY_V = 10;
const FERRY_A = 0.22;
const FERRY_DWELL = 40;
const FERRY_FARE = 300;
const FERRY_BODY_R = 350;
const RED = 0xff2a2a;
const GREEN = 0x2aff5a;
const WHITE = 0xfff6e8;
const WARM = 0xffd9a0;

const _s = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };
const _h = { yaw: 0, pitch: 0 };
const _near = { s: 0, d: 0 };
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _t = { x: 0, y: 0, z: 0 };
const _r = { x: 0, y: 0, z: 0, w: 1 };

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Landmark structures standing in the water are meshes + colliders, not terrain: the world
// still reports open deep water under the container quay, its causeway and the piers. Their
// footprints (G.landmarks.list, lot frame) are kept as obstacles: boat lanes stay clear of all
// of them, the ferry route of the quay and the causeway (it has to reach the piers).
const WATER_SITES = { container_port: 28, pier: 16, marina: 18, boat_dock: 14, isle_pier: 16, lighthouse: 12, shipwreck: 6 }; // type → margin (m)
let obstacles = null;
let avoid = 0; // 0 none, 1 big structures (quay / causeway), 2 every structure

function buildObstacles() {
  const L = G.landmarks;
  const list = L && L.list;
  if (!list || !list.length) return null;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const m = r ? WATER_SITES[r.type] : undefined;
    if (m === undefined || !Number.isFinite(r.cx + r.cz) || !(r.w > 0) || !(r.d > 0)) continue;
    const c = Math.cos(r.yaw || 0);
    const s = Math.sin(r.yaw || 0);
    const big = r.type === 'container_port';
    out.push({ type: r.type, big, cx: r.cx, cz: r.cz, c, s, x0: -r.w * 0.5 - m, x1: r.w * 0.5 + m, z0: -r.d * 0.5 - m, z1: r.d * 0.5 + m, reach: Math.hypot(r.w, r.d) * 0.5 + m });
    // the container terminal's causeway back to the shore (lm_great_big.js: lot x 86..112, from
    // the quay's -z edge up to 240 m towards the beach)
    if (big) out.push({ type: 'causeway', big: true, cx: r.cx, cz: r.cz, c, s, x0: 86 - m, x1: 112 + m, z0: -r.d * 0.5 - 250, z1: -r.d * 0.5 + 1, reach: Math.hypot(140, r.d * 0.5 + 250) + m });
  }
  return out;
}

/** structureAt(x, z, bigOnly) → obstacle whose (margin-padded) footprint contains the point | null */
export function structureAt(x, z, bigOnly) {
  if (!obstacles) obstacles = buildObstacles();
  if (!obstacles) return null;
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (bigOnly && !o.big) continue;
    const dx = x - o.cx;
    const dz = z - o.cz;
    if (dx * dx + dz * dz > o.reach * o.reach) continue;
    const lx = dx * o.c - dz * o.s;
    const lz = dx * o.s + dz * o.c;
    if (lx >= o.x0 && lx <= o.x1 && lz >= o.z0 && lz <= o.z1) return o;
  }
  return null;
}

function waterOK(x, z, depth, clear) {
  const W = G.world;
  if (!W || !W.isWater || !W.isWater(x, z)) return false;
  if (avoid && structureAt(x, z, avoid === 1)) return false;
  const wl = W.waterLevelAt(x, z);
  const h = W.heightAt(x, z);
  if (!Number.isFinite(wl) || !Number.isFinite(h) || wl - h < depth) return false;
  if (W.groundAt) {
    const g = W.groundAt(x, z, wl + clear);
    if (Number.isFinite(g) && g > wl + 0.4) return false; // pier / bridge deck too low
  }
  return true;
}

/** the dock tip: walk from the POI along ± its yaw into water */
function dockTip(p) {
  let best = null;
  for (const a of [p.yaw || 0, (p.yaw || 0) + Math.PI, (p.yaw || 0) + Math.PI / 2, (p.yaw || 0) - Math.PI / 2]) {
    const fx = Math.sin(a);
    const fz = Math.cos(a);
    for (let d = 0; d < 260; d += 6) {
      const x = p.x + fx * d;
      const z = p.z + fz * d;
      if (waterOK(x, z, 4, 3)) {
        if (!best || d < best.d) best = { x, z, d, yaw: a, land: { x: p.x + fx * Math.max(0, d - 10), z: p.z + fz * Math.max(0, d - 10) } };
        break;
      }
    }
  }
  return best;
}

/** A* over a water grid (generator: yields while it evaluates cells) → [{x, z}] or null */
function* waterRoute(a, b, depth, clear, out, av) {
  const pad = 3600;
  const x0 = Math.min(a.x, b.x) - pad;
  const z0 = Math.min(a.z, b.z) - pad;
  const nx = Math.ceil((Math.abs(a.x - b.x) + pad * 2) / CELL);
  const nz = Math.ceil((Math.abs(a.z - b.z) + pad * 2) / CELL);
  const N = nx * nz;
  const pass = new Int8Array(N); // 0 unknown, 1 ok, -1 blocked
  const g = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const idx = (i, k) => k * nx + i;
  const cx = (i) => x0 + (i + 0.5) * CELL;
  const cz = (k) => z0 + (k + 0.5) * CELL;
  const cellOf = (p) => idx(clamp(Math.floor((p.x - x0) / CELL), 0, nx - 1), clamp(Math.floor((p.z - z0) / CELL), 0, nz - 1));
  let evals = 0;
  const ok = (c) => {
    if (!pass[c]) {
      const i = c % nx;
      const k = (c / nx) | 0;
      avoid = av || 0;
      pass[c] = waterOK(cx(i), cz(k), depth, clear) ? 1 : -1;
      avoid = 0;
      evals++;
    }
    return pass[c] > 0;
  };
  const s = cellOf(a);
  const t = cellOf(b);
  pass[s] = 1;
  pass[t] = 1;
  const ti = t % nx;
  const tk = (t / nx) | 0;
  const hfn = (c) => {
    const di = Math.abs((c % nx) - ti);
    const dk = Math.abs(((c / nx) | 0) - tk);
    return (Math.max(di, dk) + 0.414 * Math.min(di, dk)) * CELL;
  };
  // binary heap of [f, cell]
  const heap = [];
  const push = (f, c) => {
    heap.push([f, c]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  g[s] = 0;
  push(hfn(s), s);
  let found = false;
  let iter = 0;
  while (heap.length) {
    const [, c] = pop();
    if (closed[c]) continue;
    closed[c] = 1;
    if (c === t) {
      found = true;
      break;
    }
    const i = c % nx;
    const k = (c / nx) | 0;
    for (let dk = -1; dk <= 1; dk++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dk) continue;
        const ii = i + di;
        const kk = k + dk;
        if (ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue;
        const n = idx(ii, kk);
        if (closed[n] || !ok(n)) continue;
        // keep clear of the shore: neighbours of blocked cells cost more
        let cost = di && dk ? CELL * 1.414 : CELL;
        if (!ok(idx(clamp(ii + di, 0, nx - 1), clamp(kk + dk, 0, nz - 1)))) cost *= 2.5;
        const ng = g[c] + cost;
        if (ng < g[n]) {
          g[n] = ng;
          from[n] = c;
          push(ng + hfn(n), n);
        }
      }
    }
    if (++iter % 200 === 0 || evals > 300) {
      evals = 0;
      yield;
    }
    if (iter > 200000) break;
  }
  if (!found) {
    out.pts = null;
    return;
  }
  const cells = [];
  for (let c = t; c >= 0; c = from[c]) cells.push({ x: cx(c % nx), z: cz((c / nx) | 0) });
  cells.reverse();
  cells[0] = { x: a.x, z: a.z };
  cells[cells.length - 1] = { x: b.x, z: b.z };
  // string pulling (line of sight over water)
  const los = (p, q) => {
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    const n = Math.ceil(d / 15);
    avoid = av || 0;
    let clearWater = true;
    for (let j = 1; j < n && clearWater; j++) if (!waterOK(p.x + ((q.x - p.x) * j) / n, p.z + ((q.z - p.z) * j) / n, depth, clear)) clearWater = false;
    avoid = 0;
    return clearWater;
  };
  const pts = [cells[0]];
  let i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    while (j > i + 1 && !los(cells[i], cells[j])) j--;
    pts.push(cells[j]);
    i = j;
    yield;
  }
  out.pts = pts;
}

const BOAT_SPEED = { fishing_boat: 6, yacht: 8, speedboat: 13, jetski: 11 };

export const Sea = {
  /** structureAt(x, z, bigOnly?) → {type, …} of the landmark structure (padded footprint) standing in the water there | null */
  structureAt(x, z, bigOnly) {
    return structureAt(x, z, bigOnly);
  },
  enabled: false,
  built: false,
  building: false,
  lanes: [],
  boats: [],
  ferry: null,
  _ents: [],
  _offs: [],
  _job: null,

  init() {
    this._offs.push(
      G.events.on('vehicle:despawn', (e) => {
        const v = e && e.vehicle;
        if (!v) return;
        for (const b of this.boats) if (b.vehicle === v) this._dropBoat(b, false);
      }),
    );
    this._offs.push(
      G.events.on('player:enterVehicle', (e) => {
        const v = e && e.vehicle;
        if (!v) return;
        for (const b of this.boats) {
          if (b.vehicle !== v) continue;
          G.events.emit('sea:boatTaken', { vehicle: v });
          this._dropBoat(b, true);
        }
      }),
    );
  },

  setEnabled(on) {
    this.enabled = !!on;
    if (this.enabled && !this.built && !this.building) this.build(false);
    if (!this.enabled) this.clear();
  },

  /** build lanes + the ferry route (sync = run the job to completion now) */
  build(sync) {
    if (this.built) return true;
    if (this.building && !sync) return false;
    if (this._job) {
      // a time-sliced build is running: drop it and build now
      if (this._job.cancel) this._job.cancel();
      this._job = null;
      this.lanes.length = 0;
      this.ferry = null;
    }
    const gen = this._buildGen();
    if (sync || !G.jobs || !G.jobs.add) {
      this.building = true;
      for (let s = gen.next(); !s.done; s = gen.next());
      return this.built;
    }
    this.building = true;
    this._job = G.jobs.add(gen, { priority: -3, key: 'transit:sea' });
    return false;
  },

  *_buildGen() {
    try {
      const W = G.world;
      const pois = (W && W.pois ? W.pois : []).filter((p) => p.type === 'pier' || p.type === 'marina' || p.type === 'boat_dock');
      const anchors = [];
      for (const p of pois) {
        if (anchors.some((a) => Math.hypot(a.poi.x - p.x, a.poi.z - p.z) < 400)) continue;
        const tip = dockTip(p);
        if (tip) anchors.push({ poi: p, tip });
        yield;
      }
      // boat lanes (clear of every structure in the water)
      obstacles = buildObstacles();
      for (const a of anchors) {
        avoid = 2;
        let lane = null;
        try {
          lane = this._laneFor(a);
        } finally {
          avoid = 0;
        }
        if (lane && !this.lanes.some((l) => Math.hypot(l.cx - lane.cx, l.cz - lane.cz) < l.r + lane.r + 250)) this.lanes.push(lane);
        yield;
      }
      // ferry: the closest pair of docks with a water route 1.5–9 km long
      const pairs = [];
      for (let i = 0; i < anchors.length; i++) for (let j = i + 1; j < anchors.length; j++) pairs.push([anchors[i], anchors[j], Math.hypot(anchors[i].tip.x - anchors[j].tip.x, anchors[i].tip.z - anchors[j].tip.z)]);
      pairs.sort((p, q) => p[2] - q[2]);
      this._dbg = { anchors: anchors.map((a) => a.poi.name + '@' + Math.round(a.tip.x) + ',' + Math.round(a.tip.z)), tries: [] };
      for (const [a, b, d] of pairs) {
        if (d < 1200 || d > 8000) continue;
        const ba = this._berth(a);
        const bb = this._berth(b);
        if (!ba || !bb) {
          this._dbg.tries.push(a.poi.name + '>' + b.poi.name + ' noberth ' + !!ba + !!bb);
          continue;
        }
        const out = { pts: null };
        // the ferry keeps off the container quay and its causeway (unless a dock lies inside them)
        const av = structureAt(ba.x, ba.z, true) || structureAt(bb.x, bb.z, true) ? 0 : 1;
        yield* waterRoute(ba, bb, 6, 16, out, av);
        this._dbg.tries.push(a.poi.name + '>' + b.poi.name + ' route ' + (out.pts ? out.pts.length : 'none'));
        if (!out.pts) continue;
        let pts = out.pts.map((p) => ({ x: p.x, y: 0, z: p.z }));
        pts = fillet(pts, 160, { step: 8 });
        const path = new Path3(resample(pts, 6, false), false);
        if (path.length < 1500 || path.length > 11000) continue;
        this._makeFerry(path, a, b, ba, bb);
        break;
      }
      this.built = true;
    } catch (err) {
      reportError(err, 'transit', 'sea build');
    }
    this.building = false;
  },

  /** a berth: the deep-water point off the dock tip */
  _berth(a) {
    const t = a.tip;
    for (let d = 20; d < 300; d += 10) {
      const x = t.x + Math.sin(t.yaw) * d;
      const z = t.z + Math.cos(t.yaw) * d;
      if (waterOK(x, z, 6, 16) && waterOK(x + 12, z, 5, 16) && waterOK(x - 12, z, 5, 16) && waterOK(x, z + 12, 5, 16) && waterOK(x, z - 12, 5, 16)) return { x, z, tip: t, poi: a.poi };
    }
    return null;
  },

  _laneFor(a) {
    const t = a.tip;
    // the direction with the longest run of open deep water
    let bestA = 0;
    let bestR = 0;
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      const fx = Math.sin(ang);
      const fz = Math.cos(ang);
      let r = 60;
      for (; r < 1200; r += 40) {
        // the first stretch leaves the dock's own harbour: only the big structures count there
        avoid = r < 180 ? 1 : 2;
        if (!waterOK(t.x + fx * r, t.z + fz * r, 5, 12)) break;
      }
      avoid = 2;
      if (r > bestR) {
        bestR = r;
        bestA = ang;
      }
    }
    if (bestR < 420) return null;
    const fx = Math.sin(bestA);
    const fz = Math.cos(bestA);
    const dist = Math.min(bestR * 0.55, 650);
    const cx = t.x + fx * dist;
    const cz = t.z + fz * dist;
    let ra = Math.min(bestR * 0.38, 380);
    let rb = Math.min(ra * 0.6, 220);
    for (let tries = 0; tries < 6; tries++) {
      const pts = [];
      let ok = true;
      for (let i = 0; i < 40; i++) {
        const u = (i / 40) * Math.PI * 2;
        const lu = Math.cos(u) * ra;
        const lv = Math.sin(u) * rb;
        const x = cx + fx * lu + fz * lv;
        const z = cz + fz * lu - fx * lv;
        if (!waterOK(x, z, 3.5, 12)) {
          ok = false;
          break;
        }
        pts.push({ x, y: 0, z });
      }
      if (ok) {
        const path = new Path3(resample(pts, 10, true), true);
        const name = a.poi.name || '';
        const kind = a.poi.type === 'marina' && /漁/.test(name) ? 'fishing' : a.poi.type === 'marina' ? 'marina' : /浜/.test(name) ? 'beach' : /漁|北/.test(name) ? 'fishing' : 'port';
        return { path, cx, cz, r: Math.max(ra, rb), kind, poi: a.poi, active: false };
      }
      ra *= 0.8;
      rb *= 0.8;
    }
    return null;
  },

  _spawnBoats() {
    const mix = { fishing: ['fishing_boat', 'fishing_boat'], marina: ['yacht', 'speedboat', 'yacht'], beach: ['jetski', 'speedboat', 'jetski'], port: ['fishing_boat', 'yacht'] };
    for (const lane of this.lanes) {
      const ids = mix[lane.kind] || mix.port;
      ids.forEach((id, i) => {
        const s0 = (lane.path.length * i) / ids.length;
        lane.path.sample(s0, _s);
        this.boats.push({ id, lane, s: s0, v: BOAT_SPEED[id] || 8, vehicle: null, npc: null, nav: null, x: _s.x, z: _s.z, yaw: _s.yaw, cool: 0 });
      });
    }
  },

  // ------------------------------------------------------------------------------------------
  // boats
  // ------------------------------------------------------------------------------------------

  _boatVehicle(b) {
    const V = G.vehicles;
    if (!V || !V.spawn) return;
    b.lane.path.sample(b.s, _s);
    const W = G.world;
    const wl = W.waterLevelAt(_s.x, _s.z);
    let v = null;
    try {
      v = V.spawn(b.id, { pos: { x: _s.x, y: wl + 0.3, z: _s.z }, yaw: _s.yaw, engineOn: true });
    } catch (err) {
      reportError(err, 'transit', 'boat spawn');
    }
    if (!v) return;
    b.vehicle = v;
    v._trfKeep = true;
    v.autoPromote = true;
    if (v.setMode) v.setMode('rail');
    try {
      b.npc = seatOccupant(v, 0, presetFor(v), ((Math.random() * 1e9) | 0) >>> 0);
    } catch (err) {
      reportError(err, 'transit', 'boat skipper');
    }
  },

  _dropBoat(b, keepVehicle) {
    const v = b.vehicle;
    b.vehicle = null;
    if (v) {
      v._trfKeep = false;
      if (!keepVehicle && b.npc && v.seatOf && v.seatOf(b.npc) >= 0) {
        try {
          despawnOccupant(b.npc);
        } catch (_) {
          /* gone */
        }
      }
      if (!keepVehicle && G.vehicles && G.vehicles.despawn && v.alive !== false && !(G.player && G.player.vehicle === v)) {
        try {
          G.vehicles.despawn(v);
        } catch (_) {
          /* already despawned */
        }
      }
    }
    b.npc = null;
    b.cool = 20;
  },

  _simBoat(b, dt) {
    const P = b.lane.path;
    const v = b.vehicle;
    if (v && v.mode === 'physics') {
      // promoted near the player: a small autopilot keeps it on the lane
      P.nearest(v.pos.x, v.pos.z, _near);
      b.s = _near.s;
      P.sample(b.s + Math.max(25, b.v * 3), _s);
      const want = Math.atan2(_s.x - v.pos.x, _s.z - v.pos.z);
      const err = wrap(want - v.yaw);
      const spd = v.speed || 0;
      const sinking = v.submerged > 0.6 || v.wrecked;
      if (sinking || !b.npc || (v.seatOf && v.seatOf(b.npc) !== 0)) {
        if (v.setControls) v.setControls({ throttle: 0, brake: 0, steer: 0 });
        if (sinking) this._dropBoat(b, true);
        return;
      }
      if (v.setControls) v.setControls({ throttle: spd < b.v ? 0.75 : 0.25, brake: 0, steer: clamp(-err * 1.8, -1, 1) });
      b.x = v.pos.x;
      b.z = v.pos.z;
      b.yaw = v.yaw;
      return;
    }
    b.s = P.norm(b.s + b.v * dt);
    P.sample(b.s, _s);
    P.heading(b.s, 12, _h);
    b.x = _s.x;
    b.z = _s.z;
    b.yaw = _h.yaw;
    if (v && v.setRailTransform) {
      const wl = G.world.waterLevelAt(b.x, b.z);
      const off = v.model && Number.isFinite(v.model.waterline) ? v.model.waterline : 0.5;
      v.setRailTransform(b.x, wl - off, b.z, b.yaw, b.v);
    }
  },

  _boatLights(b) {
    if (!b.nav) {
      b.nav = { L: NavLights.add(RED, 0.5), R: NavLights.add(GREEN, 0.5), M: NavLights.add(WHITE, 0.6) };
    }
    let wl = G.world.waterLevelAt(b.x, b.z);
    if (!Number.isFinite(wl)) wl = 0;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    const lx = Math.cos(b.yaw);
    const lz = -Math.sin(b.yaw);
    const big = b.id === 'yacht' || b.id === 'fishing_boat';
    const w = big ? 2.0 : 0.8;
    const h = big ? 2.6 : 1.1;
    NavLights.set(b.nav.L, b.x + lx * w + fx * 1.5, wl + h, b.z + lz * w + fz * 1.5);
    NavLights.set(b.nav.R, b.x - lx * w + fx * 1.5, wl + h, b.z - lz * w + fz * 1.5);
    NavLights.set(b.nav.M, b.x, wl + h + (big ? 3 : 0.7), b.z);
  },

  // ------------------------------------------------------------------------------------------
  // ferry
  // ------------------------------------------------------------------------------------------

  _makeFerry(path, a, b, ba, bb) {
    const f = {
      name: 'フェリーむげん',
      path,
      s: 0,
      v: 0,
      dir: 1,
      state: 'dock',
      t: FERRY_DWELL * 0.5,
      berths: [
        { name: (a.poi.name || '').split(' ')[0] || 'A', poi: a.poi, tip: a.tip, x: ba.x, z: ba.z, end: -1 },
        { name: (b.poi.name || '').split(' ')[0] || 'B', poi: b.poi, tip: b.tip, x: bb.x, z: bb.z, end: 1 },
      ],
      at: 0, // berth index while docked
      ramp: [0, 0], // angle per end (+1 → [0], -1 → [1]); 0 = level, 1.2 = raised
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      model: null,
      body: null,
      rampCols: [],
      ent: null,
      nav: null,
      audio: null,
      pos: new THREE.Vector3(),
      carried: [],
      hornT: 0,
    };
    this.ferry = f;
    this._ferryPose(f);
    for (const [i, br] of f.berths.entries()) {
      const ent = { type: 'structure', name: 'フェリー乗り場', pos: new THREE.Vector3(br.tip.land.x, 0, br.tip.land.z), radius: 30, alive: true, berth: i, getInteractions: berthInteractions };
      ent.pos.y = G.world.groundAt ? G.world.groundAt(ent.pos.x, ent.pos.z) : 0;
      br.ent = ent;
    }
  },

  _ferryPose(f) {
    f.path.sample(f.s, _s);
    f.path.heading(f.s, 18, _h);
    f.x = _s.x;
    f.z = _s.z;
    const wl = G.world && G.world.waterLevelAt ? G.world.waterLevelAt(f.x, f.z) : 0;
    f.y = Number.isFinite(wl) ? wl : 0;
    f.yaw = _h.yaw;
    f.pos.set(f.x, f.y, f.z);
  },

  _simFerry(f, dt) {
    // local poses of the vehicles parked on the car deck (carried with the ferry)
    const carried = f.carried;
    carried.length = 0;
    const list = G.vehicles && G.vehicles.list ? G.vehicles.list : [];
    if (f.body) {
      const c = Math.cos(f.yaw);
      const s = Math.sin(f.yaw);
      for (const v of list) {
        const dx = v.pos.x - f.x;
        const dz = v.pos.z - f.z;
        if (dx * dx + dz * dz > 36 * 36) continue;
        const lx = dx * c - dz * s; // local left
        const lz = dx * s + dz * c; // local forward
        const ly = v.pos.y - f.y;
        if (Math.abs(lx) > 6 || Math.abs(lz) > FERRY.HALF + 2 || ly < FERRY.DECK - 1.5 || ly > FERRY.DECK + 4) continue;
        if ((v.speed || 0) > 1.6 || (v.controls && Math.abs(v.controls.throttle || 0) > 0.05)) continue;
        carried.push(v, lx, lz, v.yaw);
      }
    }
    const yaw0 = f.yaw;
    const L = f.path.length;
    if (f.state === 'dock') {
      f.v = 0;
      f.t -= dt;
      const end = f.berths[f.at].end;
      const k = end > 0 ? 0 : 1;
      if (f.t > 3) f.ramp[k] = Math.max(0, f.ramp[k] - dt * 0.5);
      else f.ramp[k] = Math.min(1.2, f.ramp[k] + dt * 0.5);
      if (f.t <= 0) {
        f.state = 'sail';
        f.dir = f.at === 0 ? 1 : -1;
        G.events.emit('ferry:depart', { from: f.berths[f.at], to: f.berths[1 - f.at] });
        this._horn(f);
      }
    } else {
      const sRem = f.dir > 0 ? L - f.s : f.s;
      const sDone = L - sRem;
      const vt = Math.max(0.6, Math.min(FERRY_V, Math.sqrt(0.36 + 2 * FERRY_A * sDone), Math.sqrt(2 * FERRY_A * 0.8 * sRem)));
      f.v = vt;
      f.s = clamp(f.s + f.dir * vt * dt, 0, L);
      if ((f.dir > 0 && f.s >= L - 0.05) || (f.dir < 0 && f.s <= 0.05)) {
        f.state = 'dock';
        f.at = f.dir > 0 ? 1 : 0;
        f.t = FERRY_DWELL;
        G.events.emit('ferry:arrive', { berth: f.berths[f.at] });
        this._horn(f);
      }
    }
    this._ferryPose(f);
    // body
    const near = camDist2(f.x, f.z) < FERRY_BODY_R * FERRY_BODY_R;
    if (near && !f.body) this._ferryBody(f, true);
    else if (!near && f.body) this._ferryBody(f, false);
    if (f.body) {
      _t.x = f.x;
      _t.y = f.y;
      _t.z = f.z;
      quatYPR(_q, f.yaw, 0, 0);
      _r.x = _q.x;
      _r.y = _q.y;
      _r.z = _q.z;
      _r.w = _q.w;
      f.body.setNextKinematicTranslation(_t);
      f.body.setNextKinematicRotation(_r);
      this._rampColliders(f);
    }
    // carry parked vehicles
    if (carried.length && (f.v > 0 || f.yaw !== yaw0)) {
      const c = Math.cos(f.yaw);
      const s = Math.sin(f.yaw);
      const dyaw = f.yaw - yaw0;
      for (let i = 0; i < carried.length; i += 4) {
        const v = carried[i];
        const lx = carried[i + 1];
        const lz = carried[i + 2];
        const nx = f.x + lx * c + lz * s;
        const nz = f.z - lx * s + lz * c;
        if (v.setTransform) v.setTransform(nx, v.pos.y, nz, carried[i + 3] + dyaw);
      }
    }
  },

  _horn(f) {
    if (G.audio && camDist2(f.x, f.z) < 900 * 900) G.audio.play('horn', { pos: f.pos, volume: 0.9, pitch: 0.45 });
  },

  _ferryBody(f, on) {
    const P = G.physics;
    if (!on) {
      if (f.body && P) P.remove(f.body);
      f.body = null;
      f.rampCols.length = 0;
      f._rampKey = null;
      if (f.ent && G.entities) G.entities.remove(f.ent);
      f.ent = null;
      return;
    }
    if (!P || !P.RAPIER) return;
    const R = P.RAPIER;
    const F = FERRY;
    const box = (x, y, z, hx, hy, hz) => R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z);
    const descs = [
      box(0, (F.DECK - 2.4) / 2, 0, 6.2, (F.DECK + 2.4) / 2, F.HALF), // hull up to the car deck
      box(6.15, F.DECK + 0.6, 0, 0.2, 0.6, F.HALF), // bulwarks
      box(-6.15, F.DECK + 0.6, 0, 0.2, 0.6, F.HALF),
      box(5.75, (F.DECK + F.UPPER) / 2, 0, 0.45, (F.UPPER - F.DECK) / 2, F.CASING_Z), // casings
      box(-5.75, (F.DECK + F.UPPER) / 2, 0, 0.45, (F.UPPER - F.DECK) / 2, F.CASING_Z),
      box(0, F.UPPER + 0.15, 0, 6.4, 0.15, F.CASING_Z + 1), // passenger deck
      box(0, F.UPPER + 1.5, 0, 5.3, 1.2, F.CASING_Z - 2), // saloon
      box(0, F.UPPER + 3.8, 0, 4.2, 1.1, 3.0), // wheelhouse
    ];
    const ent = { type: 'structure', name: f.name, pos: f.pos, radius: 30, alive: true, dynamic: true, ferry: f, getInteractions: ferryInteractions };
    f.ent = ent;
    if (G.entities) G.entities.add(ent);
    quatYPR(_q, f.yaw, 0, 0);
    f.body = P.addBody({ type: 'kinematic', pos: { x: f.x, y: f.y, z: f.z }, rot: { x: _q.x, y: _q.y, z: _q.z, w: _q.w }, colliders: descs, groups: 'STATIC', entity: ent });
    ent.body = f.body;
    f._rampKey = null;
  },

  /** ramp colliders follow the ramp angles (rebuilt when an angle changes noticeably) */
  _rampColliders(f) {
    const key = Math.round(f.ramp[0] * 10) + ':' + Math.round(f.ramp[1] * 10);
    if (key === f._rampKey) return;
    f._rampKey = key;
    const P = G.physics;
    for (const c of f.rampCols) P.remove(c);
    f.rampCols.length = 0;
    const R = P.RAPIER;
    const F = FERRY;
    for (const [k, end] of [
      [0, 1],
      [1, -1],
    ]) {
      const a = f.ramp[k];
      // hinge at (0, DECK, end*HALF); the ramp extends outward, raised by angle a
      const cz = end * (F.HALF + Math.cos(a) * F.RAMP_L * 0.5);
      const cy = F.DECK + Math.sin(a) * F.RAMP_L * 0.5 - 0.12;
      _q.setFromAxisAngle(_v.set(1, 0, 0), -a * end);
      const d = R.ColliderDesc.cuboid(F.RAMP_W, 0.12, F.RAMP_L / 2).setTranslation(0, cy, cz).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
      const col = P.addCollider(f.body, d, { groups: 'STATIC', entity: f.ent });
      if (col) f.rampCols.push(col);
    }
  },

  _ferryVisual(f) {
    const d2 = camDist2(f.x, f.z);
    if (!f.model && d2 < 5000 * 5000) {
      try {
        f.model = createFerry();
        if (G.scene) G.scene.add(f.model.group);
      } catch (err) {
        reportError(err, 'transit', 'ferry model');
      }
    }
    if (f.model) {
      const g = f.model.group;
      g.visible = d2 < 5000 * 5000;
      g.position.set(f.x, f.y, f.z);
      quatYPR(g.quaternion, f.yaw, 0, 0);
      f.model.setRamp(1, f.ramp[0]);
      f.model.setRamp(-1, f.ramp[1]);
    }
    // lights: side lights, masthead, stern, deck lamps
    if (!f.nav) {
      f.nav = [NavLights.add(RED, 0.9), NavLights.add(GREEN, 0.9), NavLights.add(WHITE, 1.0), NavLights.add(WHITE, 0.8), NavLights.add(WARM, 1.6, { day: 0 }), NavLights.add(WARM, 1.6, { day: 0 })];
    }
    const F = FERRY;
    const put = (id, lx, ly, lz) => {
      _v.set(lx, ly, lz);
      quatYPR(_q, f.yaw, 0, 0);
      _v.applyQuaternion(_q);
      NavLights.set(id, f.x + _v.x, f.y + _v.y, f.z + _v.z);
    };
    const front = f.state === 'sail' ? f.dir : 1;
    put(f.nav[0], 6.3 * front, F.UPPER + 4.8, 0);
    put(f.nav[1], -6.3 * front, F.UPPER + 4.8, 0);
    put(f.nav[2], 0, F.UPPER + 8.0, 0);
    put(f.nav[3], 0, F.DECK + 1.6, -front * (F.HALF - 0.5));
    put(f.nav[4], 0, F.UPPER - 0.3, 6);
    put(f.nav[5], 0, F.UPPER - 0.3, -6);
    // engine
    if (d2 < 350 * 350 && G.audio && G.audio.engine) {
      if (!f.audio) f.audio = G.audio.engine('marine');
      if (f.audio) {
        if (f.audio.setPos) f.audio.setPos(f.pos);
        if (f.audio.update) f.audio.update({ rpm: 0.2 + (f.v / FERRY_V) * 0.5, rpmAbs: 600 + f.v * 80, load: f.v > 0.5 ? 0.6 : 0.1, speed: f.v, gear: 1, throttle: f.v / FERRY_V });
      }
    } else if (f.audio) {
      f.audio.stop();
      f.audio = null;
    }
    // berth interaction entities while the player is near
    for (const br of f.berths) {
      const near = camDist2(br.ent.pos.x, br.ent.pos.z) < 250 * 250;
      if (near && !br.added && G.entities) {
        G.entities.add(br.ent);
        br.added = true;
      } else if (!near && br.added && G.entities) {
        G.entities.remove(br.ent);
        br.added = false;
      }
    }
  },

  /** onFerry() → true when the player stands / sits in a vehicle on the ferry */
  onFerry() {
    const f = this.ferry;
    const p = G.player;
    if (!f || !p) return false;
    const pos = p.vehicle ? p.vehicle.pos : p.pos;
    const dx = pos.x - f.x;
    const dz = pos.z - f.z;
    const c = Math.cos(f.yaw);
    const s = Math.sin(f.yaw);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const ly = pos.y - f.y;
    return Math.abs(lx) < 6.8 && Math.abs(lz) < FERRY.HALF + 1 && ly > FERRY.DECK - 1.5 && ly < FERRY.UPPER + 6;
  },

  /** board(): teleports the player (and their vehicle) onto the docked ferry's car deck */
  board() {
    const f = this.ferry;
    const p = G.player;
    if (!f || !p || f.state !== 'dock') return false;
    const E = G.economy;
    if (E && E.spend && !E.spend(FERRY_FARE, 'ferry')) {
      if (G.ui) G.ui.notify('お金が足りません', { type: 'bad', icon: 'yen' });
      return false;
    }
    const end = f.berths[f.at].end;
    const v = p.vehicle;
    const c = Math.cos(f.yaw);
    const s = Math.sin(f.yaw);
    // free lane: the first lane slot without a vehicle
    let lx = 0;
    const lz = end * (v ? 10 : 15);
    for (const cand of [2.9, -2.9, 0]) {
      const x = f.x + cand * c + lz * s;
      const z = f.z - cand * s + lz * c;
      if (!(G.vehicles && G.vehicles.list.some((o) => o !== v && Math.hypot(o.pos.x - x, o.pos.z - z) < 4))) {
        lx = cand;
        break;
      }
    }
    const x = f.x + lx * c + lz * s;
    const z = f.z - lx * s + lz * c;
    const yaw = end > 0 ? f.yaw + Math.PI : f.yaw;
    if (!f.body) this._ferryBody(f, true);
    if (v && v.setTransform) v.setTransform(x, f.y + FERRY.DECK + 0.9, z, yaw);
    else p.teleport(x, f.y + FERRY.DECK + 0.1, z, yaw);
    if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
    if (G.ui) G.ui.notify(f.name + 'に乗船しました', { icon: 'boat' });
    if (G.stats && G.stats.inc) G.stats.inc('ferryRides', 1);
    G.events.emit('ferry:board', { ferry: f });
    return true;
  },

  /** skip(): while sailing on board — fade, move the ferry (and everything on its deck) close to
   * the destination and advance the clock by the skipped sailing time */
  skip() {
    const f = this.ferry;
    const p = G.player;
    if (!f || !p || f.state !== 'sail' || !this.onFerry() || f._skipping) return false;
    f._skipping = true;
    const run = () => {
      f._skipping = false;
      if (f.state !== 'sail') return;
      const L = f.path.length;
      const s1 = f.dir > 0 ? Math.max(f.s, L - 200) : Math.min(f.s, 200);
      const skipped = Math.abs(s1 - f.s);
      // everything on the deck, in ferry space
      const c0 = Math.cos(f.yaw);
      const s0 = Math.sin(f.yaw);
      const loc = [];
      const onDeck = (pos) => {
        const dx = pos.x - f.x;
        const dz = pos.z - f.z;
        const lx = dx * c0 - dz * s0;
        const lz = dx * s0 + dz * c0;
        const ly = pos.y - f.y;
        return Math.abs(lx) < 7 && Math.abs(lz) < FERRY.HALF + 2 && ly > FERRY.DECK - 1.5 && ly < FERRY.UPPER + 6 ? [lx, ly, lz] : null;
      };
      for (const v of G.vehicles ? G.vehicles.list : []) {
        const l = onDeck(v.pos);
        if (l) loc.push(v, l, v.yaw - f.yaw);
      }
      const pl = p.vehicle ? null : onDeck(p.pos);
      const pyaw = p.yaw - f.yaw;
      const yaw0 = f.yaw;
      f.s = s1;
      this._ferryPose(f);
      if (f.body) {
        quatYPR(_q, f.yaw, 0, 0);
        f.body.setTranslation({ x: f.x, y: f.y, z: f.z }, true);
        f.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      }
      const c = Math.cos(f.yaw);
      const s = Math.sin(f.yaw);
      const at = (l) => [f.x + l[0] * c + l[2] * s, f.y + l[1], f.z - l[0] * s + l[2] * c];
      for (let i = 0; i < loc.length; i += 3) {
        const w = at(loc[i + 1]);
        if (loc[i].setTransform) loc[i].setTransform(w[0], w[1] + 0.05, w[2], f.yaw + loc[i + 2]);
      }
      if (pl) {
        const w = at(pl);
        p.teleport(w[0], w[1] + 0.05, w[2], f.yaw + pyaw);
      }
      void yaw0;
      const T = G.time;
      if (T && T.setHour && Number.isFinite(T.hour)) {
        const hourSec = (T.dayLengthSec || 1440) / 24;
        T.setHour((T.hour + Math.min(3, skipped / FERRY_V / hourSec)) % 24);
      }
      if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
    };
    if (G.ui && G.ui.fade) {
      Promise.resolve(G.ui.fade(true, 0.5))
        .then(() => {
          run();
          return G.ui.fade(false, 0.6);
        })
        .catch((err) => reportError(err, 'transit', 'ferry skip'));
    } else run();
    return true;
  },

  /** alight(): back to the dock (docked only) */
  alight() {
    const f = this.ferry;
    const p = G.player;
    if (!f || !p || f.state !== 'dock' || !this.onFerry()) return false;
    const br = f.berths[f.at];
    const land = br.tip.land;
    const y = G.world.groundAt ? G.world.groundAt(land.x, land.z) : NaN;
    const yaw = br.tip.yaw + Math.PI;
    if (p.vehicle && p.vehicle.setTransform) p.vehicle.setTransform(land.x, NaN, land.z, yaw);
    else p.teleport(land.x, Number.isFinite(y) ? y + 0.1 : NaN, land.z, yaw);
    if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
    return true;
  },

  // ------------------------------------------------------------------------------------------

  fixedUpdate(dt) {
    if (!this.enabled || !this.built) return;
    if (this.ferry) this._simFerry(this.ferry, dt);
    for (const b of this.boats) this._simBoat(b, dt);
  },

  update(dt) {
    if (!this.enabled || !this.built) return;
    if (!this.boats.length && this.lanes.length) this._spawnBoats();
    for (const lane of this.lanes) {
      const d2 = camDist2(lane.cx, lane.cz);
      if (!lane.active && d2 < LANE_NEAR * LANE_NEAR) lane.active = true;
      else if (lane.active && d2 > LANE_FAR * LANE_FAR) lane.active = false;
    }
    for (const b of this.boats) {
      if (b.cool > 0) b.cool -= dt;
      if (b.lane.active && !b.vehicle && b.cool <= 0) {
        // spawn out of sight only (or far enough)
        const d2 = camDist2(b.x, b.z);
        if (d2 > 140 * 140 || !b.x) this._boatVehicle(b);
        else b.cool = 3;
      } else if (!b.lane.active && b.vehicle) this._dropBoat(b, false);
      this._boatLights(b);
    }
    if (this.ferry) this._ferryVisual(this.ferry);
  },

  onJump() {
    // nothing positional to reset: lanes activate / deactivate by distance
  },

  clear() {
    for (const b of this.boats) {
      if (b.vehicle) this._dropBoat(b, !!(G.player && G.player.vehicle === b.vehicle));
      if (b.nav) for (const k in b.nav) NavLights.remove(b.nav[k]);
      b.nav = null;
    }
    this.boats.length = 0;
    for (const lane of this.lanes) lane.active = false;
    const f = this.ferry;
    if (f) {
      this._ferryBody(f, false);
      if (f.model) f.model.dispose();
      f.model = null;
      if (f.nav) for (const id of f.nav) NavLights.remove(id);
      f.nav = null;
      if (f.audio) f.audio.stop();
      f.audio = null;
      for (const br of f.berths) {
        if (br.added && G.entities) G.entities.remove(br.ent);
        br.added = false;
      }
    }
    disposeFerryKit();
  },

  stats() {
    const f = this.ferry;
    return {
      enabled: this.enabled,
      built: this.built,
      lanes: this.lanes.map((l) => l.kind + ':' + Math.round(l.path.length)),
      boats: this.boats.length,
      real: this.boats.filter((b) => b.vehicle).length,
      ferry: f ? { state: f.state, at: f.at, s: Math.round(f.s), len: Math.round(f.path.length), v: +f.v.toFixed(1), from: f.berths[0].name, to: f.berths[1].name, body: !!f.body } : null,
    };
  },
};

function berthInteractions(player) {
  const f = Sea.ferry;
  if (!this._it) this._it = [];
  this._it.length = 0;
  if (f && f.state === 'dock' && f.at === this.berth && !Sea.onFerry()) {
    this._it.push({ id: 'ferry_board', label: 'フェリーに乗る ¥' + FERRY_FARE, icon: 'boat', priority: 5, action: () => Sea.board() });
  }
  void player;
  return this._it;
}

function ferryInteractions(player) {
  const f = Sea.ferry;
  if (!this._it) this._it = [];
  this._it.length = 0;
  if (f && f.state === 'dock' && Sea.onFerry()) this._it.push({ id: 'ferry_alight', label: 'フェリーを降りる', icon: 'exit', priority: 5, action: () => Sea.alight() });
  else if (f && f.state === 'sail' && Sea.onFerry() && f.dir) this._it.push({ id: 'ferry_skip', label: '到着までスキップ', icon: 'skip_next', priority: 3, action: () => Sea.skip() });
  void player;
  return this._it;
}

export default Sea;
