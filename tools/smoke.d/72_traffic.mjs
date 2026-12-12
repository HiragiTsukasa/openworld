// Traffic scenario (G.traffic / G.aiDrivers): ambient population is bounded, keeps left and in
// lane, stops at red, no deadlock at a signalised junction over 3 minutes, parked cars exist and
// can be entered, rail <-> physics promotion, pursue closes in; a 4-way junction released from
// all-red with mixed rail / physics queues, a bicycle on a ~6 % climb, a three-point turn in a
// dead end, a tank on a goto route, siren yielding + overtaking, spawnAI armed, spawnRacer
// rail / pace, downtown density by day; ambulance dispatch to a corpse, teleport cleanup without
// leaks. Positions and lanes come from queries (never hard-coded coordinates or lane ids).

export const timeout = 900;

export default async (page, h) => {
  // ---- clean start next to the nearest busy signalised junction --------------------------------
  const start = await h.evalG((G) => {
    G.traffic.setAmbient(false);
    G.traffic.clear();
    G.vehicles.clear();
    G.npcs.clear();
    if (G.debug.resetState) G.debug.resetState();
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
    const out = { maxList: 0, maxPhys: 0, physOver: 0, physAt: null, cap: 0, keepLeft: 0, keepRight: 0, latSum: 0, latN: 0, redStops: 0, deadlocked: [], parkedSeen: 0 };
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
      // the physics budget exactly as aiDrivers hands it out: vehicles that must be dynamic (no driver,
      // gave up but not at rest yet, forced physics, off the lane graph / off the path / recovering) take
      // their slots first, the nearest drivers share what is left (2 at least), and a driver within 32 m of
      // the player is on physics whatever the budget (a kinematic rail car beside the player would shove
      // physics bodies around; 36 m here: the sample is taken a step after the hand-out)
      {
        let must = 0;
        let near = 0;
        let disc = 0;
        for (const v of G.traffic.list) {
          if (v.mode !== 'physics') continue;
          const d = v.ai && v.ai.active ? v.ai : null;
          if (!d || d.hopeless || !d.railAllowed || !d.laneMode || !d.cur.valid || Math.abs(d.latErr) > 1.5 || v.upsideDown || d.kturn || d.recT > 0) must++;
          else if (d.distP < 36) near++;
          else disc++;
        }
        const free = Math.max(0, Math.max(2, G.aiDrivers.maxPhysics - must) - near);
        if (disc - free > out.physOver) {
          out.physOver = disc - free;
          out.physAt = { phys: s.physics, must, near, disc, free };
        }
      }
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
  // (was `maxPhys <= budget` on the raw count: that also fails on what the hand-out allows by design — a queue
  // of more than the budget inside the 32 m ring round the player, a car that gave up and is still rolling.
  // One vehicle of slack: a driver whose state changed between the hand-out and the sample.)
  h.assert(run.physOver <= 1, 'physics vehicles within budget (max ' + run.maxPhys + ' / ' + (start.maxPhys || 0) + ', beyond the hand-out by ' + run.physOver + ' ' + JSON.stringify(run.physAt) + ')');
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

  // ---- 4-way junction released from all-red: queues on every arm, mixed rail / physics ----------
  const fw = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const R = G.roads;
    G.traffic.setAmbient(false);
    G.traffic.clear();
    if (G.debug.seedRandom) G.debug.seedRandom(74);
    const sp = G.world && G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    const nodes = R.intersections;
    const incoming = (n) => {
      const ls = [];
      for (const A of n.arms) for (const l of A.atA ? A.segment.lanesBack : A.segment.lanesFwd) ls.push(l);
      return ls;
    };
    let best = null;
    let bd = Infinity;
    for (const n of nodes) {
      if (n.control !== 'signal' || n.arms.length !== 4) continue;
      if (n.arms.some((A) => !(A.atA ? A.segment.lanesBack : A.segment.lanesFwd).length)) continue;
      if (nodes.some((m) => m !== n && Math.hypot(m.x - n.x, m.z - n.z) < 60)) continue;
      if (incoming(n).some((l) => l.length < 40 || l.traffic === false)) continue;
      const d = Math.hypot(n.x - sp.x, n.z - sp.z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    out.node = best ? best.id : null;
    if (!best) return out;
    const n = best;
    // the player ~50 m off the junction: the physics budget is shared, far queues run on rails
    p.teleport(n.x + 36, NaN, n.z + 36, 0);
    G.debug.settle(15000);
    const inc = incoming(n);
    // wait for the all-red window (both signal groups red), then queue cars on every approach
    for (let i = 0; i < 200 && !inc.every((l) => R.laneSignal(l) === 'red'); i++) G.debug.advance(0.25, { render: false });
    out.allRed = inc.every((l) => R.laneSignal(l) === 'red');
    G.aiDrivers.resetTelemetry();
    const defs = ['sedan', 'compact', 'kei_car', 'wagon', 'taxi', 'van'];
    const cars = [];
    let k = 0;
    for (const l of inc) {
      for (const back of [7, 16]) {
        const v = G.traffic.spawnAI(defs[k % defs.length], { lane: l, s: l.length - back, mode: 'cruise', keep: true, rail: k % 3 === 2 ? false : undefined, speed: 0, occupants: false });
        k++;
        if (v && v.ai) cars.push({ v, d: v.ai, crossed: false, rail: false, phys: false });
      }
    }
    out.cars = cars.length;
    let t = 0;
    for (; t < 100 && cars.some((c) => !c.crossed); t++) {
      G.debug.advance(1, { render: false });
      for (const c of cars) {
        if (t < 20) {
          if (c.d.lod === 'rail') c.rail = true;
          else c.phys = true;
        }
        const cur = c.d.cur;
        if (!c.crossed && cur && cur.valid && !cur.onConn && cur.lane && cur.lane.from === n.id) c.crossed = true;
        if (c.d.hopeless) c.hl = true;
      }
    }
    out.t = t;
    out.rail = cars.filter((c) => c.rail).length;
    out.phys = cars.filter((c) => c.phys).length;
    out.crossed = cars.filter((c) => c.crossed).length;
    out.hopeless = cars.filter((c) => c.hl).length;
    out.left = cars.filter((c) => !c.crossed).slice(0, 4).map((c) => c.v.def.id + ' ' + c.d.describe() + ' lod=' + c.d.lod + ' yield=' + (c.d.yieldWhy || '-') + ' blk=' + c.d.blockKind);
    const T = G.aiDrivers.telemetry;
    out.red = T.redRuns - T.redRunsIntended;
    out.col = T.collisions;
    out.mutual = T.mutual || 0;
    G.traffic.clear();
    return out;
  });
  h.log('4-way all-red release: ' + JSON.stringify(fw));
  h.assert(fw.node !== null && fw.allRed && fw.cars >= 8, 'queued ' + fw.cars + ' cars on every arm of a 4-way signal during all-red (node ' + fw.node + ')');
  h.assert(fw.rail > 0 && fw.phys > 0, 'the queues mix rail and physics cars (' + fw.rail + ' rail / ' + fw.phys + ' physics)');
  h.assert(fw.crossed === fw.cars && fw.hopeless === 0, 'every queued car crossed the junction, none gave up (' + fw.crossed + '/' + fw.cars + ' in ' + fw.t + ' s) ' + JSON.stringify(fw.left || []));
  h.assert(fw.red === 0, 'no red-light runs after the all-red release (' + fw.red + ')');

  // ---- an AI bicycle climbs a ~6 % grade at a sensible speed -------------------------------------
  const bk = await h.evalG((G) => {
    const out = {};
    const R = G.roads;
    const p = G.player;
    G.traffic.clear();
    const sp = G.world && G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    // a lane with a steady 5.5–8 % climb over 45+ m, starting 8 m in, nearly straight
    let best = null;
    let bd = Infinity;
    for (const l of R.lanes) {
      if (!l || l.length < 70 || (l.type !== 'street' && l.type !== 'arterial') || l.traffic === false) continue;
      const q = l.points;
      let s = 0;
      let i0 = -1;
      for (let i = 1; i < q.length && i0 < 0; i++) {
        s += Math.hypot(q[i].x - q[i - 1].x, q[i].z - q[i - 1].z);
        if (s > 8) i0 = i;
      }
      if (i0 < 0 || i0 >= q.length - 1) continue;
      const a = q[i0];
      let j = i0;
      let d = 0;
      while (j < q.length - 1 && d < 50) {
        d += Math.hypot(q[j + 1].x - q[j].x, q[j + 1].z - q[j].z);
        j++;
      }
      if (d < 45) continue;
      const b = q[j];
      const g = (b.y - a.y) / d;
      if (g < 0.055 || g > 0.08) continue;
      const h0 = Math.atan2(q[i0 + 1].x - a.x, q[i0 + 1].z - a.z);
      const h1 = Math.atan2(b.x - a.x, b.z - a.z);
      if (Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0))) > 0.15) continue;
      const dd = Math.hypot(a.x - sp.x, a.z - sp.z);
      if (dd < bd) {
        bd = dd;
        best = { lane: l, g, x: a.x, z: a.z, s: s };
      }
    }
    out.found = !!best;
    if (!best) return out;
    out.grade = best.g;
    p.teleport(best.x + 6, NaN, best.z + 6, 0);
    G.debug.settle(15000);
    const v = G.traffic.spawnAI('bicycle', { lane: best.lane, s: Math.max(0, best.s - 2), mode: 'cruise', keep: true, rail: false, occupants: false });
    out.spawned = !!(v && v.ai);
    if (!out.spawned) return out;
    let y0 = 0;
    let x0 = 0;
    let z0 = 0;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 15; i++) {
      G.debug.advance(1, { render: false });
      if (i === 4) {
        x0 = v.pos.x;
        y0 = v.pos.y;
        z0 = v.pos.z;
      }
      if (i > 4) {
        sum += v.speed;
        n++;
      }
    }
    const run = Math.hypot(v.pos.x - x0, v.pos.z - z0);
    out.climb = run > 1 ? (v.pos.y - y0) / run : 0;
    out.speed = sum / Math.max(1, n);
    out.hopeless = !!v.ai.hopeless;
    G.traffic.clear();
    return out;
  });
  h.log('bicycle climb: ' + JSON.stringify(bk));
  h.assert(bk.found && bk.spawned, 'found a ~6 % climb for the bicycle test (' + ((bk.grade || 0) * 100).toFixed(1) + ' %)');
  h.assert(bk.speed >= 3 && bk.climb > 0.03 && !bk.hopeless, 'an AI bicycle climbs it at >= 3 m/s (' + (bk.speed || 0).toFixed(2) + ' m/s on ' + ((bk.climb || 0) * 100).toFixed(1) + ' %)');

  // ---- three-point turn at a dead end too narrow for a U-turn -----------------------------------
  const kt = await h.evalG((G) => {
    const out = {};
    const R = G.roads;
    const p = G.player;
    G.traffic.clear();
    if (G.debug.seedRandom) G.debug.seedRandom(75);
    const sp = G.world && G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    // a dead-end lane (its only exit is the U-turn onto the other carriageway), the turn narrower
    // than a sedan's turning circle, its last 35 m nearly straight and flat
    let best = null;
    let bd = Infinity;
    for (const l of R.lanes) {
      if (!l || l.traffic === false || l.length < 45 || l.turns.length !== 1 || l.turns[0] !== 'uturn') continue;
      if (l.type !== 'street' && l.type !== 'arterial' && l.type !== 'rural') continue;
      const nl = R.lanes[l.next[0]];
      if (!nl || nl.length < 25) continue;
      const q = l.points;
      const a = q[q.length - 1];
      const b = nl.points[0];
      if (Math.hypot(b.x - a.x, b.z - a.z) > 6) continue;
      let i = q.length - 1;
      while (i > 0 && l.cum[q.length - 1] - l.cum[i] < 35) i--;
      const c = q[i];
      if (Math.abs(a.y - c.y) > 2) continue;
      const hA = Math.atan2(a.x - c.x, a.z - c.z);
      const hB = Math.atan2(q[q.length - 1].x - q[q.length - 2].x, q[q.length - 1].z - q[q.length - 2].z);
      if (Math.abs(Math.atan2(Math.sin(hA - hB), Math.cos(hA - hB))) > 0.2) continue;
      const d = Math.hypot(a.x - sp.x, a.z - sp.z);
      if (d < bd) {
        bd = d;
        best = { lane: l, next: nl, x: a.x, z: a.z, h: hA };
      }
    }
    out.found = !!best;
    if (!best) return out;
    // the player off to the side, short of the dead end
    p.teleport(best.x - Math.sin(best.h) * 30 + Math.cos(best.h) * 12, NaN, best.z - Math.cos(best.h) * 30 - Math.sin(best.h) * 12, 0);
    G.debug.settle(15000);
    G.aiDrivers.resetTelemetry();
    const v = G.traffic.spawnAI('sedan', { lane: best.lane, s: best.lane.length - 30, mode: 'cruise', keep: true, rail: false, occupants: false });
    out.spawned = !!(v && v.ai);
    if (!out.spawned) return out;
    const d = v.ai;
    out.frames = [];
    let kturn = false;
    let t = 0;
    for (; t < 50 && !out.reached; t += 0.5) {
      G.debug.advance(0.5, { render: false });
      if (d.kturn) kturn = true;
      const c = d.cur;
      if (c && c.valid && !c.onConn && c.lane === best.next && c.s > 2) out.reached = true;
      if (d.hopeless) out.hopeless = true;
    }
    out.t = t;
    out.kturn = kturn;
    out.kturns = G.aiDrivers.telemetry.kturns || 0;
    const fy = Math.sin(v.yaw) * Math.sin(best.h) + Math.cos(v.yaw) * Math.cos(best.h);
    out.reversed = fy < -0.5;
    out.state = d.describe();
    G.traffic.clear();
    return out;
  });
  h.log('three-point turn: ' + JSON.stringify(kt));
  h.assert(kt.found && kt.spawned, 'found a dead end narrower than a turning circle');
  h.assert(kt.kturn && kt.kturns >= 1 && kt.reached && kt.reversed && !kt.hopeless, 'a car turns round at the dead end in moves and drives back out (' + kt.t + ' s, ' + kt.state + ')');

  // ---- tracked vehicle: a tank reaches a goto target without endless reversing ------------------
  const tk = await h.evalG((G) => {
    const out = {};
    const R = G.roads;
    const p = G.player;
    G.traffic.clear();
    if (G.debug.seedRandom) G.debug.seedRandom(76);
    const ds = G.debug.findDriveSpot(p.pos.x, p.pos.z, { length: 60, maxGrade: 0.06, left: 2, right: 2 });
    out.spot = !!ds;
    if (!ds) return out;
    // a destination 90–140 m away by road, off the starting street (turns on the way)
    let dest = null;
    for (let i = 0; i < 24 && !dest; i++) {
      const c = R.randomLaneNear(ds.x, ds.z, 90, 140);
      if (!c || c.lane === R.lanes[ds.lane] || c.lane.segment === R.lanes[ds.lane].segment) continue;
      if ((c.lane.type !== 'street' && c.lane.type !== 'arterial') || c.lane.traffic === false) continue;
      const path = R.findPath(ds.x, ds.z, c.x, c.z);
      if (path && path.length < 260) dest = { x: c.x, y: c.y, z: c.z };
    }
    out.dest = !!dest;
    if (!dest) return out;
    p.teleport((ds.x + dest.x) / 2 + 6, NaN, (ds.z + dest.z) / 2 + 6, 0);
    G.debug.settle(15000);
    const v = G.traffic.spawnAI('tank', { lane: ds.lane, s: ds.s, mode: 'goto', dest, keep: true, rail: false, occupants: false });
    out.spawned = !!(v && v.ai);
    if (!out.spawned) return out;
    const d = v.ai;
    let rev = 0;
    let t = 0;
    out.d0 = Math.hypot(v.pos.x - dest.x, v.pos.z - dest.z);
    for (; t < 90 && !d.arrived; t += 0.5) {
      G.debug.advance(0.5, { render: false });
      if (v.speed < -0.3) rev += 0.5;
      if (d.hopeless) out.hopeless = true;
    }
    out.t = t;
    out.rev = rev;
    out.arrived = !!d.arrived;
    out.d1 = Math.hypot(v.pos.x - dest.x, v.pos.z - dest.z);
    out.tracked = !!d.tracked;
    out.state = d.describe();
    G.traffic.clear();
    return out;
  });
  h.log('tank goto: ' + JSON.stringify(tk));
  h.assert(tk.spot && tk.dest && tk.spawned && tk.tracked, 'a tank drives a goto route in tracked mode');
  h.assert(tk.arrived && !tk.hopeless && tk.rev <= 5, 'the tank reaches the target (' + (tk.d0 || 0).toFixed(0) + ' -> ' + (tk.d1 || 0).toFixed(0) + ' m in ' + tk.t + ' s) reversing ' + tk.rev + ' s (<= 5)');

  // ---- siren: the car ahead eases to the kerb and slows, the police car overtakes ---------------
  const sy = await h.evalG((G) => {
    const out = {};
    const R = G.roads;
    const p = G.player;
    G.traffic.clear();
    if (G.debug.seedRandom) G.debug.seedRandom(77);
    // a long straight two-way street (overtaking across the centre line)
    const sp = G.world && G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    let ds = null;
    for (let i = 0; i < 8 && !ds; i++) {
      const c = G.debug.findDriveSpot(sp.x + i * 300, sp.z - i * 200, { length: 220, maxTurn: 0.06, maxGrade: 0.05, types: ['street', 'arterial'] });
      if (c && !R.lanes[c.lane].segment.oneWay && R.lanes[c.lane].length - c.s > 220) ds = c;
    }
    out.spot = !!ds;
    if (!ds) return out;
    const lane = R.lanes[ds.lane];
    const fx = Math.sin(ds.yaw);
    const fz = Math.cos(ds.yaw);
    const along = (v) => (v.pos.x - ds.x) * fx + (v.pos.z - ds.z) * fz;
    // the player beside the road, ahead of the action
    p.teleport(ds.x + fx * 70 + fz * 12, NaN, ds.z + fz * 70 - fx * 12, 0);
    G.debug.settle(15000);
    const car = G.traffic.spawnAI('compact', { lane, s: ds.s + 45, mode: 'cruise', keep: true, rail: false, speedFactor: 0.6, occupants: false });
    // a second slow car ahead of it: the police car overtakes the whole queue
    const car2 = G.traffic.spawnAI('sedan', { lane, s: ds.s + 58, mode: 'cruise', keep: true, rail: false, speedFactor: 0.6, occupants: false });
    const pol = G.traffic.spawnAI('police', { lane, s: ds.s + 5, mode: 'goto', dest: R.lanePoint(lane, ds.s + 215), keep: true, rail: false, siren: true, occupants: false });
    out.spawned = !!(car && car.ai && car2 && car2.ai && pol && pol.ai);
    if (!out.spawned) return out;
    G.debug.advance(3, { render: false });
    out.v0 = car.speed;
    let latMax = 0;
    let vMin = car.speed;
    let passT = -1;
    let pulled = false;
    for (let t = 0; t < 40 && passT < 0; t++) {
      G.debug.advance(0.5, { render: false });
      const close = along(car) - along(pol) < 35;
      if (car.ai.pullT > 0) pulled = true;
      if (close) {
        latMax = Math.max(latMax, car.ai.latOff);
        vMin = Math.min(vMin, car.speed);
      }
      if (along(pol) > Math.max(along(car), along(car2)) + 6) passT = 3 + t * 0.5;
    }
    out.pulled = pulled;
    out.latMax = latMax;
    out.vMin = vMin;
    out.passT = passT;
    out.carLane = car.ai.cur.valid ? car.ai.cur.lane.id !== lane.id : false;
    out.pol = pol.ai.describe();
    G.traffic.clear();
    return out;
  });
  h.log('siren yield: ' + JSON.stringify(sy));
  h.assert(sy.spot && sy.spawned, 'found a straight two-way street for the siren test');
  h.assert(sy.pulled && (sy.latMax > 0.3 || sy.carLane) && sy.vMin < Math.max(1.5, sy.v0 * 0.6), 'the car ahead of a siren eases to the kerb and slows (lat ' + (sy.latMax || 0).toFixed(2) + ' m, ' + (sy.v0 || 0).toFixed(1) + ' -> ' + (sy.vMin || 0).toFixed(1) + ' m/s)');
  h.assert(sy.passT > 0, 'the police car overtakes the queue of two (' + sy.passT + ' s, ' + sy.pol + ')');

  // ---- spawnAI armed, spawnRacer rail / pace ---------------------------------------------------
  const opt = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    G.traffic.clear();
    const at = { x: p.pos.x + 25, y: p.pos.y + 30, z: p.pos.z + 25 };
    const a = G.traffic.spawnAI('helicopter', { pos: at, mode: 'stop', keep: true, armed: true, occupants: false });
    const b = G.traffic.spawnAI('helicopter', { pos: { x: at.x - 50, y: at.y, z: at.z }, mode: 'stop', keep: true, occupants: false });
    out.armed = a && Array.isArray(a.weapons) ? a.weapons.length : -1;
    out.plain = b && Array.isArray(b.weapons) ? b.weapons.length : 0;
    G.traffic.clear();
    const ds = G.debug.findDriveSpot(p.pos.x, p.pos.z, { length: 160, maxTurn: 0.08 });
    if (!ds) return out;
    const lane = G.roads.lanes[ds.lane];
    const route = [G.roads.lanePoint(lane, ds.s + 80), G.roads.lanePoint(lane, ds.s + 150)].map((q) => ({ x: q.x, z: q.z }));
    const r1 = G.traffic.spawnRacer('sports', route, 0.5, { lane, s: ds.s, rail: true, pace: 1.2 });
    const r2 = G.traffic.spawnRacer('sports', route, 0.5, { lane, s: ds.s + 12 });
    out.racers = !!(r1 && r2);
    if (!out.racers) return out;
    out.rail1 = r1.driver.railAllowed;
    out.rail2 = r2.driver.railAllowed;
    out.sf1 = r1.driver.speedFactor;
    out.sf2 = r2.driver.speedFactor;
    r1.setPace(0.8);
    out.sf1b = r1.driver.speedFactor;
    G.traffic.clear();
    return out;
  });
  h.log('options: ' + JSON.stringify(opt));
  h.assert(opt.armed > 0 && opt.plain === 0, 'spawnAI({armed}) arms a helicopter, the default stays unarmed (' + opt.armed + ' / ' + opt.plain + ' weapons)');
  h.assert(opt.racers && opt.rail1 === true && opt.rail2 === false, 'spawnRacer({rail}) allows rail mode only when asked');
  h.assert(opt.racers && Math.abs(opt.sf1 / opt.sf2 - 1.2) < 0.01 && Math.abs(opt.sf1b / opt.sf2 - 0.8) < 0.01, 'spawnRacer({pace}) and racer.setPace scale the speed factor (' + [opt.sf1, opt.sf2, opt.sf1b].map((x) => (x || 0).toFixed(3)).join(' / ') + ')');

  // ---- downtown by day: the budget fills the streets near the camera (q = high) -----------------
  const dn = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    G.traffic.setAmbient(false);
    G.traffic.clear();
    if (G.debug.seedRandom) G.debug.seedRandom(78);
    const q0 = G.quality.level;
    G.debug.setQuality('high');
    if (G.debug.setTime) G.debug.setTime(13);
    // the downtown core: the nearest street spot to the central plaza area (query by position)
    const ds = G.debug.findDriveSpot(-20, 120, { length: 30, maxTurn: 0.3, maxGrade: 0.1, maxR: 200 });
    const x = ds ? ds.x : -20;
    const z = ds ? ds.z : 120;
    p.teleport(x + 4, NaN, z + 4, 0);
    G.debug.settle(20000);
    const W = G.world;
    const di = W && W.districtAt ? W.districtAt(x, z) : null;
    out.district = di ? di.type : null;
    out.cap = G.traffic.cap;
    G.traffic.setDensity(1);
    G.traffic.setAmbient(true);
    G.debug.advance(30, { render: false });
    // 12 samples over 60 s: AI cars within 150 m (the near-camera budget) and how many of them move
    let sum = 0;
    let sumNear = 0;
    let n = 0;
    let lo = Infinity;
    for (let i = 0; i < 12; i++) {
      G.debug.advance(5, { render: false });
      let moving = 0;
      let near = 0;
      for (const v of G.traffic.list) {
        if (!v.ai || Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z) >= 150) continue;
        near++;
        if (Math.abs(v.speed) > 1) moving++;
      }
      sum += moving;
      sumNear += near;
      n++;
      lo = Math.min(lo, moving);
    }
    out.mean = sum / n;
    out.nearMean = sumNear / n;
    out.min = lo;
    out.near = G.traffic._nearCount;
    G.traffic.setAmbient(false);
    G.traffic.clear();
    G.debug.setQuality(q0);
    out.q = G.quality.level;
    return out;
  });
  h.log('downtown density: ' + JSON.stringify(dn));
  // Thresholds from the measured distribution (rel-finish A/B: commits dbe8add and d6aadc2, 7 seeds
  // each, plus the suite runs; 12 samples / 60 s per run): AI cars within 150 m averaged 10.2-14.2
  // per run and moving ones 6.0-10.5 (overall 8.07 vs 7.75: no regression, the per-seed spread is
  // chaotic — the old ">= 8 moving" sat at the median and failed about half the seeds). The
  // recycler only aims at nearShare (0.6) of the target near the camera, so the mean hovers just
  // above it: asserted are half the cap within nearR 150 m (the budget is spent where it is seen)
  // and a flowing street (mean >= 4 moving: a jam or a deadlock drops it to 0-2).
  h.assert(dn.nearMean >= 0.5 * dn.cap, 'downtown at 13:00 (q=high): the budget fills the streets near the camera (mean ' + (dn.nearMean || 0).toFixed(1) + ' AI cars within 150 m, >= 0.5 x cap ' + dn.cap + ', ' + dn.district + ')');
  h.assert(dn.mean >= 4, 'downtown at 13:00 (q=high): the traffic flows (mean ' + (dn.mean || 0).toFixed(1) + ' moving cars within 150 m >= 4, min ' + dn.min + ')');

  // ---- ambulance dispatched to a corpse (stub) ------------------------------------------------
  const amb = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const n = window.__trfNode;
    p.teleport(n.x + 22, NaN, n.z + 22, 0);
    G.debug.settle(10000);
    const corpse = { type: 'npc', alive: false, dead: true, pos: { x: n.x + 8, y: p.pos.y, z: n.z + 8 } };
    // (diagnostics: a refused dispatch / a silent siren names its cause in the assertion below)
    out.jobs0 = G.traffic.services.jobs.map((j) => j.kind + ':' + j.phase).join(',');
    out.veh0 = G.vehicles.list.length;
    const job = G.traffic.dispatch('ambulance', corpse.pos, { target: corpse });
    out.job = !!job;
    if (!job) return out;
    G.debug.advance(0.5, { render: false });
    const v = job.vehicle;
    out.def = v && v.def.id;
    out.siren = !!(v && v.sirenOn);
    out.state05 = job.phase + (v ? ' alive=' + (v.alive !== false) + ' wrecked=' + !!v.wrecked + ' ai=' + !!(v.ai && v.ai.active) + ' d=' + Math.round(Math.hypot(v.pos.x - corpse.pos.x, v.pos.z - corpse.pos.z)) : ' no vehicle');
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
  h.assert(amb.job && /ambulance/.test(amb.def || '') && amb.siren, 'ambulance dispatched with siren (' + amb.def + ', ' + (amb.state05 || 'no job') + ', jobs before [' + amb.jobs0 + '], ' + amb.veh0 + ' vehicles)');
  // still on its way after 60 s (a long route): it must have closed in; on scene: it must really be there (a
  // driver stopped at a lane end for a pending lane change used to report its arrival 200 m short)
  h.assert(amb.phase === 'enroute' ? amb.dMin < amb.d0 - 40 : amb.dMin < 30, 'ambulance drives to the corpse (' + (amb.d0 || 0).toFixed(0) + ' -> ' + (amb.dMin || 0).toFixed(0) + ' m, ' + amb.phase + ')');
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
