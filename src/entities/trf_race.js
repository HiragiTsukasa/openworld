// MUGEN CITY — traffic stage 2: street racers and convoys for missions (helpers of traffic.js,
// exposed as G.traffic.spawnRacer / G.traffic.convoy).
//
// spawnRacer(defId, route, skill, opts) → {vehicle, driver, progress(), finished, remove()}
//   route: [{x, z, radius?}] checkpoints (the race starts at route[0] unless opts.pos/yaw/lane);
//   skill 0..1 scales speed factor (0.86–1.12), aggression and nitro use; opts: {loops, lane, s,
//   pos, yaw, color, onCheckpoint(i, lap), onFinish(racer), rail (default false: cheap rail mode
//   while far from the player), pace (default 1: multiplies the speed factor)}.
// convoy(defs, route, opts) → {vehicles, drivers, leader, alive(), arrived, clear()}
//   defs: vehicle ids (first = leader). The leader drives `goto` along the route waypoints (one
//   after the other), the others `escort` the vehicle ahead of them. opts: {speedFactor, siren,
//   onArrive(convoy), onBroken(convoy, vehicle)}.

import { G, reportError } from '../core/game.js';

function startLane(route, opts) {
  const R = G.roads;
  if (opts && opts.lane) return { lane: opts.lane, s: opts.s || 0 };
  const p = opts && opts.pos ? opts.pos : route && route[0];
  if (!p || !R || !R.nearestLane) return null;
  const nl = R.nearestLane(p.x, p.z, 60);
  if (!nl || !nl.lane) return null;
  return { lane: nl.lane, s: nl.s };
}

export function spawnRacer(traffic, defId, route, skill, opts) {
  const o = opts || {};
  if (!Array.isArray(route) || !route.length) return null;
  const k = Math.max(0, Math.min(1, Number.isFinite(skill) ? skill : 0.5));
  const st = startLane(route, o);
  const spawnOpts = {
    mode: 'race',
    persona: 'racer',
    checkpoints: route,
    speedFactor: (0.86 + k * 0.26) * (o.pace > 0 ? o.pace : 1),
    aggression: 0.35 + k * 0.6,
    keep: true,
    // (rail: cheap kinematic driving while far from the player — the same race line)
    rail: o.rail === true,
    occupants: o.occupants,
    color: o.color,
    seed: o.seed,
    persistent: true,
  };
  if (st) {
    spawnOpts.lane = st.lane;
    spawnOpts.s = st.s;
  } else if (o.pos) {
    spawnOpts.pos = o.pos;
    spawnOpts.yaw = o.yaw || 0;
  } else return null;
  let v = null;
  try {
    v = traffic.spawnAI(defId || 'sports', spawnOpts);
  } catch (err) {
    reportError(err, 'traffic', 'spawnRacer');
  }
  if (!v || !v.ai) return null;
  const d = v.ai;
  const racer = {
    vehicle: v,
    driver: d,
    skill: k,
    finished: false,
    finishT: 0,
    pace: o.pace > 0 ? o.pace : 1,
    /** setPace(p) — rubber-banding: multiplies the skill's speed factor (1 = as spawned) */
    setPace(p) {
      racer.pace = p > 0 ? p : 1;
      d.speedFactor = (0.86 + k * 0.26) * racer.pace;
    },
    progress() {
      const n = route.length;
      const loops = d.loops || 1;
      const cp = d.cpIdx || 0;
      const lap = d.lap || 0;
      const nx = route[Math.min(cp, n - 1)];
      const dist = nx ? Math.hypot(v.pos.x - nx.x, v.pos.z - nx.z) : 0;
      const done = racer.finished ? 1 : Math.min(1, (lap * n + cp) / (n * loops));
      return { checkpoint: cp, lap, loops, fraction: done, distToNext: dist, finished: racer.finished };
    },
    remove() {
      traffic.remove(v);
    },
  };
  d.setCheckpoints(route, {
    loops: o.loops || 1,
    onCheckpoint: (dr, i, lap) => {
      if (typeof o.onCheckpoint === 'function') o.onCheckpoint(i, lap);
      if (dr.arrived && !racer.finished) {
        racer.finished = true;
        racer.finishT = G.time ? G.time.now : 0;
        if (typeof o.onFinish === 'function') {
          try {
            o.onFinish(racer);
          } catch (err) {
            reportError(err, 'traffic', 'racer onFinish');
          }
        }
        G.events.emit('traffic:raceFinish', { racer });
      }
    },
  });
  // skill also decides how freely the boost is used (aidriver reads boostUse when present)
  d.boostUse = 0.3 + k * 0.7;
  return racer;
}

export function convoy(traffic, defs, route, opts) {
  const o = opts || {};
  if (!Array.isArray(defs) || !defs.length || !Array.isArray(route) || !route.length) return null;
  const R = G.roads;
  const st = startLane(route, o);
  if (!st || !R) return null;
  const vehicles = [];
  const drivers = [];
  // spawn back to front along the start lane, 13 m apart
  let lane = st.lane;
  let s = st.s;
  for (let i = 0; i < defs.length; i++) {
    const v = traffic.spawnAI(defs[i], { lane, s: Math.max(2, s), mode: i === 0 ? 'goto' : 'escort', keep: true, rail: o.rail === true, siren: !!o.siren, speedFactor: (o.speedFactor || 0.85) * (o.pace > 0 ? o.pace : 1), persistent: true, armed: o.armed });
    if (!v) break;
    vehicles.push(v);
    drivers.push(v.ai);
    s -= 13;
    if (s < 3 && lane.prev && lane.prev.length && R.lanes) {
      const pl = R.lanes[lane.prev[0]];
      if (pl) {
        lane = pl;
        s += pl.length;
      }
    }
  }
  if (!vehicles.length) return null;
  const c = {
    vehicles,
    drivers,
    leader: vehicles[0],
    wp: 0,
    arrived: false,
    alive() {
      let n = 0;
      for (const v of vehicles) if (v.alive !== false && !v.wrecked) n++;
      return n;
    },
    clear() {
      for (const v of vehicles) traffic.remove(v);
      vehicles.length = 0;
    },
  };
  const next = () => {
    const L = c.leader;
    if (!L || !L.ai) return;
    if (c.wp >= route.length) {
      c.arrived = true;
      if (typeof o.onArrive === 'function') {
        try {
          o.onArrive(c);
        } catch (err) {
          reportError(err, 'traffic', 'convoy onArrive');
        }
      }
      G.events.emit('traffic:convoyArrive', { convoy: c });
      return;
    }
    const p = route[c.wp++];
    L.ai.setMode('goto');
    L.ai.setDest(p.x, p.z, { onArrive: next });
  };
  next();
  for (let i = 1; i < vehicles.length; i++) if (vehicles[i].ai) vehicles[i].ai.setMode('escort', vehicles[i - 1]);
  // broken links: a destroyed member makes the next one follow the one ahead of it
  const off = G.events.on('vehicle:destroyed', (e) => {
    const k = vehicles.indexOf(e && e.vehicle);
    if (k < 0) return;
    if (typeof o.onBroken === 'function') o.onBroken(c, e.vehicle);
    if (k === 0) {
      // promote the next intact vehicle to leader
      const nl = vehicles.find((v, i) => i > 0 && v.alive !== false && !v.wrecked && v.ai);
      if (nl) {
        c.leader = nl;
        c.wp = Math.max(0, c.wp - 1);
        next();
      }
    } else {
      const ahead = vehicles.slice(0, k).reverse().find((v) => v.alive !== false && !v.wrecked);
      const behind = vehicles[k + 1];
      if (behind && behind.ai && ahead) behind.ai.setMode('escort', ahead);
    }
  });
  const prevClear = c.clear;
  c.clear = () => {
    if (typeof off === 'function') off();
    prevClear();
  };
  return c;
}
