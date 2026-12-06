// Traffic scenario (G.traffic / G.aiDrivers): ambient population is bounded, keeps left and in
// lane, stops at red, no deadlock at a signalised junction over 3 minutes, parked cars exist and
// can be entered, rail <-> physics promotion, pursue closes in, ambulance dispatch to a corpse,
// teleport cleanup without leaks. Positions come from queries (never hard-coded coordinates).

export const timeout = 900;

export default async (page, h) => {
  // ---- clean start next to the nearest busy signalised junction --------------------------------
  const start = await h.evalG((G) => {
    G.traffic.setAmbient(false);
    G.traffic.clear();
    G.vehicles.clear();
    G.npcs.clear();
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    if (G.debug.seedRandom) G.debug.seedRandom(72);
    const sp = G.world && G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    let best = null;
    let bd = Infinity;
    // a stand-alone signalised junction (no other node within 45 m: overlapping junction
    // clusters are a road-geometry case of their own)
    const nodes = G.roads.intersections;
    for (const n of nodes) {
      if (n.control !== 'signal' || n.arms.length < 3) continue;
      if (nodes.some((m) => m !== n && Math.hypot(m.x - n.x, m.z - n.z) < 45)) continue;
      const d = Math.hypot(n.x - sp.x, n.z - sp.z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    if (!best) return { ok: false };
    window.__trfNode = best;
    p.teleport(best.x + 22, NaN, best.z + 22, 0);
    G.debug.settle(20000);
    G.aiDrivers.resetTelemetry();
    G.aiDrivers.debugLog = [];
    // other scenarios share the page: full density, late morning
    G.traffic.setDensity(1);
    if (G.debug.setTime) G.debug.setTime(10.5);
    G.traffic.setAmbient(true);
    return { ok: true, node: best.id, d: bd, cap: G.quality.trafficCap || G.quality.get?.('trafficCap'), maxPhys: G.aiDrivers.maxPhysics };
  });
  h.assert(start.ok, 'found a signalised junction (node ' + start.node + ')');

  // ---- 3 minutes of ambient traffic at the junction --------------------------------------------
  const run = await h.evalG((G) => {
    const out = { maxList: 0, maxPhys: 0, cap: 0, keepLeft: 0, keepRight: 0, latSum: 0, latN: 0, redStops: 0, deadlocked: [], parkedSeen: 0 };
    const n = window.__trfNode;
    const R = G.roads;
    const still = new Map();
    out.giveUps = [];
    const offH = G.events.on('traffic:hopeless', (e) => {
      if (out.giveUps.length < 8) out.giveUps.push(e.why + ' ' + e.vehicle.def.id + ' ' + e.driver.describe() + ' lane=' + (e.driver.cur.lane ? e.driver.cur.lane.id : '-') + ' conn=' + e.driver.cur.onConn + ' push=' + (e.driver.pushT || 0).toFixed(1) + ' P=' + e.vehicle.pos.x.toFixed(0) + ',' + e.vehicle.pos.z.toFixed(0));
    });
    // lateral position of a vehicle relative to its segment centre line, + = driver's left
    const segLeft = (lane, x, z) => {
      const seg = lane.segment;
      const pts = seg && seg.points;
      if (!pts || pts.length < 2) return null;
      let bi = 0;
      let bd = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const vx = b.x - a.x;
        const vz = b.z - a.z;
        const L2 = vx * vx + vz * vz || 1;
        let t = ((x - a.x) * vx + (z - a.z) * vz) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = (a.x + vx * t - x) ** 2 + (a.z + vz * t - z) ** 2;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      const a = pts[bi];
      const b = pts[bi + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / L;
      const tz = (b.z - a.z) / L;
      const lat = (x - a.x) * tz - (z - a.z) * tx; // + = left of a→b
      return lane.dir > 0 ? lat : -lat;
    };
    for (let step = 0; step < 90; step++) {
      G.debug.advance(2, { render: false });
      const s = G.traffic.stats();
      out.cap = Math.max(out.cap, s.cap || 0);
      if (G.traffic.list.length > out.maxList) out.maxList = G.traffic.list.length;
      if (s.physics > out.maxPhys) out.maxPhys = s.physics;
      out.parkedSeen = Math.max(out.parkedSeen, G.traffic.parked.length);
      const t = G.time.game;
      for (const d of G.aiDrivers.list) {
        const v = d.vehicle;
        const c = d.cur;
        // keep left / lane keeping, sampled on plain lanes away from junctions
        if (c && c.valid && !c.onConn && c.lane && d.lcT <= 0 && d.latGoal === 0 && Math.abs(d.latOff) < 0.05 && !d.react && Math.abs(v.speed) > 2 && c.s > 15 && c.remaining > 15) {
          const lat = segLeft(c.lane, v.pos.x, v.pos.z);
          if (lat !== null && !(c.lane.segment.oneWay)) {
            if (lat > 0.4) out.keepLeft++;
            else out.keepRight++;
          }
          if (d.lod === 'physics') {
            out.latSum += Math.abs(d.latErr);
            out.latN++;
          }
        }
        // stopped at a red light
        if (c && !c.onConn && c.lane && R.laneRule(c.lane) === 'signal' && R.laneSignal(c.lane) === 'red' && Math.abs(v.speed) < 0.5 && c.remaining < 30) out.redStops++;
        // deadlock watch: a cruising car near the junction that has not moved for a long time
        let rec = still.get(v);
        if (!rec || Math.hypot(v.pos.x - rec.x, v.pos.z - rec.z) > 2) {
          rec = { x: v.pos.x, z: v.pos.z, t };
          still.set(v, rec);
        }
        const near = Math.hypot(v.pos.x - n.x, v.pos.z - n.z) < 70;
        if (d.hopeless) out.hopeless = (out.hopeless || 0) + 1;
        if (near && t - rec.t > 75 && d.mode === 'cruise' && !d.react && !d.hopeless && !(d.recTries > 0) && !(d.lead && d.lead.ai && (d.lead.ai.hopeless || d.lead.ai.recTries > 0)) && !v.parked && out.deadlocked.length < 6) out.deadlocked.push(v.def.id + ' ' + d.describe() + ' ctl=' + [v.controls.throttle, v.controls.brake, v.controls.steer].map((x) => (+x).toFixed(2)).join(',') + ' sp=' + v.speed.toFixed(2) + ' st=' + d.stuckT.toFixed(1) + ' rec=' + d.recTries + ' hl=' + d.hopeless + ' conn=' + c.onConn + ' s=' + (c.valid ? c.s.toFixed(1) + '/' + c.el.length.toFixed(1) : '-') + ' lat=' + d.latOff.toFixed(1) + '/' + d.latErr.toFixed(1) + ' off=' + d.offPath.toFixed(1) + ' blk=' + d.blockKind + ' drv=' + v.isDrivable() + ' up=' + !!v.upsideDown + ' y=' + v.pos.y.toFixed(1) + ' age=' + d.age.toFixed(0));
      }
    }
    offH();
    const T = G.aiDrivers.telemetry;
    out.tel = { vmin: T.vehicleSeconds / 60, col: T.collisions, red: T.redRuns - T.redRunsIntended, crossings: T.signalCrossings, peak: T.peakMs, lat: T.latErrSum / Math.max(1, T.latErrN) };
    out.capNow = G.traffic.stats().cap;
    out.redLog = (G.aiDrivers.debugLog || []).filter((l) => l.startsWith('red')).slice(0, 4);
    G.aiDrivers.debugLog = null;
    out.errors = G.debug.errors.length;
    return out;
  });
  h.log('traffic run: ' + JSON.stringify(run));
  const cap = Math.max(run.capNow || 0, run.cap || 0, 10);
  h.assert(run.maxList > 4 && run.maxList <= cap && run.maxList <= 40, 'ambient traffic is populated and bounded (max ' + run.maxList + ' / cap ' + cap + ')');
  h.assert(run.maxPhys <= (start.maxPhys || 14), 'physics vehicles within budget (max ' + run.maxPhys + ')');
  const kl = run.keepLeft / Math.max(1, run.keepLeft + run.keepRight);
  h.assert(run.keepLeft + run.keepRight > 30 && kl > 0.95, 'vehicles keep left (' + (kl * 100).toFixed(1) + ' % of ' + (run.keepLeft + run.keepRight) + ' samples)');
  const lat = run.latSum / Math.max(1, run.latN);
  h.assert(run.latN > 10 && lat < 0.5, 'vehicles stay in lane (mean lateral error ' + lat.toFixed(2) + ' m)');
  h.assert(run.redStops > 0 && run.tel.crossings > 4 && run.tel.red === 0, 'vehicles stop at red (' + run.redStops + ' stop samples, ' + run.tel.crossings + ' crossings, ' + run.tel.red + ' red runs)');
  h.assert(run.deadlocked.length === 0, 'no deadlock at the junction after 3 minutes ' + JSON.stringify(run.deadlocked));
  h.assert(run.tel.col / Math.max(1, run.tel.vmin) < 0.1, 'AI collisions per vehicle-minute ~0 (' + run.tel.col + ' in ' + run.tel.vmin.toFixed(1) + ' veh-min)');

  // ---- parked cars exist and can be entered ----------------------------------------------------
  const pk = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    // a chunk with parking spots near the junction (query), approached from 130 m away
    const n = window.__trfNode;
    let spot = null;
    let sd = Infinity;
    // chunks: 256 m, origin at -8192 (ARCHITECTURE §config)
    const cx0 = Math.floor((n.x + 8192) / 256);
    const cz0 = Math.floor((n.z + 8192) / 256);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const sp = G.roads.parkingSpots(cx0 + dx, cz0 + dz);
        if (!sp || !sp.length) continue;
        for (const s of sp) {
          const d = Math.hypot(s.x - n.x, s.z - n.z);
          if (d < sd) {
            sd = d;
            spot = s;
          }
        }
      }
    }
    out.spot = !!spot;
    if (!spot) return out;
    const before = G.traffic.parked.length;
    p.teleport(spot.x + 6, NaN, spot.z + 6, 0);
    G.debug.settle(10000);
    for (let i = 0; i < 12 && G.traffic.parked.length <= before; i++) G.debug.advance(1, { render: false });
    G.debug.advance(1, { render: false });
    out.parked = G.traffic.parked.length;
    // nearest unlocked parked car
    let car = null;
    let cd = Infinity;
    for (const v of G.traffic.parked) {
      if (v.locked) continue;
      const d = Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z);
      if (d < cd) {
        cd = d;
        car = v;
      }
    }
    out.locked = G.traffic.parked.filter((v) => v.locked).length;
    if (!car) return out;
    p.teleport(car.pos.x + Math.cos(car.yaw) * 2.4, NaN, car.pos.z - Math.sin(car.yaw) * 2.4, 0);
    G.debug.advance(0.2, { render: false });
    p.enterVehicle(car, 0, { instant: true });
    G.debug.advance(1, { render: false });
    out.entered = p.vehicle === car;
    out.released = !G.traffic.parked.includes(car);
    out.kept = !!car.persistent;
    p.exitVehicle({ instant: true });
    G.debug.advance(0.5, { render: false });
    out.foot = p.state === 'foot';
    return out;
  });
  h.log('parked: ' + JSON.stringify(pk));
  h.assert(pk.spot && pk.parked > 0, 'parked cars fill the parking spots (' + pk.parked + ', ' + pk.locked + ' locked)');
  h.assert(pk.entered && pk.released && pk.kept && pk.foot, 'a parked car can be entered, leaves the parked pool and is kept');

  // ---- rail <-> physics promotion, pursue -------------------------------------------------------
  const lp = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    G.traffic.setAmbient(false);
    G.traffic.clear();
    G.debug.advance(0.3, { render: false });
    const ds = G.debug.findDriveSpot(p.pos.x, p.pos.z, { length: 160, maxTurn: 0.08, maxGrade: 0.06 });
    out.spot = !!ds;
    if (!ds) return out;
    const lane = G.roads.lanes[ds.lane];
    // promotion: a far rail car becomes physics when the player comes close, and back
    const s0 = ds.s;
    const side = (d) => ({ x: ds.x + Math.sin(ds.yaw) * d + Math.cos(ds.yaw) * 9, z: ds.z + Math.cos(ds.yaw) * d - Math.sin(ds.yaw) * 9 });
    const far = side(-140);
    p.teleport(far.x, NaN, far.z, 0);
    G.debug.settle(10000);
    const car = G.traffic.spawnAI('sedan', { lane, s: s0 + 40, mode: 'stop', keep: true });
    G.debug.advance(1, { render: false });
    out.railFar = car && car.mode;
    const near = side(40);
    p.teleport(near.x, NaN, near.z, 0);
    G.debug.advance(1.5, { render: false });
    out.physNear = car.mode;
    p.teleport(far.x, NaN, far.z, 0);
    G.debug.advance(3, { render: false });
    out.railAgain = car.mode;
    G.traffic.remove(car);
    // pursue: a pursuer 45 m behind a cruising car closes the distance
    const mid = side(30);
    p.teleport(mid.x, NaN, mid.z, 0);
    G.debug.settle(10000);
    const target = G.traffic.spawnAI('compact', { lane, s: s0 + 55, mode: 'cruise', keep: true, speedFactor: 0.55, rail: false });
    const chaser = G.traffic.spawnAI('police', { lane, s: s0 + 10, mode: 'pursue', target, keep: true, aggression: 0.2, rail: false, siren: true });
    G.debug.advance(0.5, { render: false });
    out.d0 = target.pos.distanceTo(chaser.pos);
    let dMin = out.d0;
    for (let i = 0; i < 24; i++) {
      G.debug.advance(0.5, { render: false });
      dMin = Math.min(dMin, target.pos.distanceTo(chaser.pos));
    }
    out.dMin = dMin;
    out.chaserMode = chaser.ai && chaser.ai.mode;
    G.traffic.clear();
    return out;
  });
  h.log('lod / pursue: ' + JSON.stringify(lp));
  h.assert(lp.spot, 'found a straight lane for the AI tests');
  h.assert(lp.railFar === 'rail' && lp.physNear === 'physics' && lp.railAgain === 'rail', 'rail -> physics promotion near the player and back (' + [lp.railFar, lp.physNear, lp.railAgain].join(' -> ') + ')');
  h.assert(lp.dMin < Math.min(18, lp.d0 - 20), "'pursue' closes the distance (" + (lp.d0 || 0).toFixed(1) + ' -> ' + (lp.dMin || 0).toFixed(1) + ' m)');

  // ---- ambulance dispatched to a corpse (stub) ------------------------------------------------
  const amb = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const n = window.__trfNode;
    p.teleport(n.x + 22, NaN, n.z + 22, 0);
    G.debug.settle(10000);
    const corpse = { type: 'npc', alive: false, dead: true, pos: { x: n.x + 8, y: p.pos.y, z: n.z + 8 } };
    const job = G.traffic.dispatch('ambulance', corpse.pos, { target: corpse });
    out.job = !!job;
    if (!job) return out;
    G.debug.advance(0.5, { render: false });
    const v = job.vehicle;
    out.def = v && v.def.id;
    out.siren = !!(v && v.sirenOn);
    const d = () => Math.hypot(v.pos.x - corpse.pos.x, v.pos.z - corpse.pos.z);
    out.d0 = d();
    let dMin = out.d0;
    for (let i = 0; i < 60 && job.phase === 'enroute'; i++) {
      G.debug.advance(1, { render: false });
      if (v.alive !== false) dMin = Math.min(dMin, d());
    }
    out.dMin = dMin;
    out.phase = job.phase;
    G.traffic.clear();
    out.jobsAfterClear = G.traffic.services.jobs.length;
    return out;
  });
  h.log('ambulance: ' + JSON.stringify(amb));
  h.assert(amb.job && /ambulance/.test(amb.def || '') && amb.siren, 'ambulance dispatched with siren (' + amb.def + ')');
  h.assert(amb.phase !== 'enroute' || amb.dMin < amb.d0 - 40, 'ambulance drives to the corpse (' + (amb.d0 || 0).toFixed(0) + ' -> ' + (amb.dMin || 0).toFixed(0) + ' m, ' + amb.phase + ')');
  h.assert(amb.jobsAfterClear === 0, 'traffic.clear cancels service jobs');

  // ---- teleport cleanup: nothing leaks --------------------------------------------------------
  const tp = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const n = window.__trfNode;
    p.teleport(n.x + 22, NaN, n.z + 22, 0);
    G.debug.settle(10000);
    G.traffic.setAmbient(true);
    G.debug.advance(20, { render: false });
    const old = G.traffic.list.slice();
    out.before = old.length;
    out.parkedBefore = G.traffic.parked.length;
    // far away: the old population must go, a new one grows around the new position
    const far = G.debug.findDriveSpot(n.x + 1400, n.z + 1400, { length: 40 }) || G.debug.findDriveSpot(n.x - 1400, n.z - 1400, { length: 40 });
    out.far = !!far;
    if (far) {
      p.teleport(far.x + 8, NaN, far.z + 8, 0);
      G.debug.settle(20000);
      G.debug.advance(4, { render: false });
      out.oldLeft = old.filter((v) => G.traffic.list.includes(v) || G.vehicles.list.includes(v)).length;
      out.oldParked = G.traffic.parked.filter((v) => Math.hypot(v.pos.x - n.x, v.pos.z - n.z) < 400).length;
    }
    G.traffic.setAmbient(false);
    G.traffic.clear();
    G.debug.advance(1, { render: false });
    out.list = G.traffic.list.length;
    out.parked = G.traffic.parked.length;
    out.drivers = G.aiDrivers.list.length;
    // (the parked car the player drove above is kept on purpose: last 3 player vehicles persist)
    out.vehicles = G.vehicles.list.filter((v) => !v.persistent).length;
    out.playerKept = G.traffic.playerUsed ? G.traffic.playerUsed.length : 0;
    out.trafficNpcs = G.npcs.list ? G.npcs.list.filter((c) => c.traffic || (c.vehicle && c.vehicle.ai)).length : 0;
    out.errors = G.debug.errors.length;
    for (const v of G.traffic.playerUsed.slice()) G.vehicles.despawn(v);
    out.playerUsedAfter = G.traffic.playerUsed.length;
    p.teleport(n.x + 22, NaN, n.z + 22, 0);
    return out;
  });
  h.log('cleanup: ' + JSON.stringify(tp));
  h.assert(tp.before > 3, 'traffic repopulated before the teleport (' + tp.before + ')');
  h.assert(!tp.far || (tp.oldLeft === 0 && tp.oldParked === 0), 'a long teleport despawns the old traffic and parked cars (' + tp.oldLeft + ' / ' + tp.oldParked + ' left)');
  h.assert(tp.list === 0 && tp.parked === 0 && tp.drivers === 0 && tp.vehicles === 0 && tp.trafficNpcs === 0, 'clear leaves no vehicles, drivers or occupants behind ' + JSON.stringify(tp));
  h.assert(tp.playerKept >= 1 && tp.playerUsedAfter === 0, 'the player-used car is kept, and forgotten once despawned');
};
