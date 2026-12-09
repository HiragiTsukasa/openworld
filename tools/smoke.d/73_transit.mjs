// Transit scenario (G.transit): taxi hail → ride → skip → arrival with the fare charged; a bus
// stops at a stop and drives on; the monorail completes a station stop with the player standing
// inside and on the roof while it moves; an airliner lands and parks, another one takes off;
// boat lanes / ferry route stay on water and the ferry carries the player; everything is released
// after teleporting away and after clear(). Positions come from queries, never hard-coded.

export const timeout = 900;

export default async (page, h) => {
  // ---- clean start -------------------------------------------------------------------------------
  const base = await h.evalG((G) => {
    G.traffic.setAmbient(false);
    G.traffic.clear();
    G.vehicles.clear();
    if (G.npcs && G.npcs.clear) G.npcs.clear();
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    if (G.debug.seedRandom) G.debug.seedRandom(73);
    G.debug.setTime(11);
    if (G.economy && G.economy.add) G.economy.add(20000, 'test');
    const sp = G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    window.__trn = { ev: [] };
    for (const e of ['taxi:board', 'taxi:start', 'taxi:skip', 'taxi:arrive', 'taxi:end', 'bus:stop', 'rail:arrive', 'rail:board', 'air:land', 'air:park', 'air:takeoff', 'ferry:depart', 'ferry:arrive', 'ferry:board']) {
      G.events.on(e, () => window.__trn.ev.push(e));
    }
    return { sp, money: G.economy ? G.economy.money : 0, errors: G.debug.errors.length };
  });
  h.assert(!!G_ok(base), 'transit scenario starts');

  // ---- taxi ----------------------------------------------------------------------------------------
  const taxi = await h.evalG((G) => {
    const sp = G.world.spawnPoint;
    const nl = G.roads.nearestLane(sp.x, sp.z, 200);
    if (!nl) return { ok: false, why: 'no lane' };
    const v = G.traffic.spawnAI('taxi', { lane: nl.lane, s: Math.max(5, Math.min(nl.lane.length - 5, nl.s)), mode: 'taxi', keep: true });
    if (!v) return { ok: false, why: 'no taxi' };
    G.transit.taxi.adopt(v);
    G.player.teleport(v.pos.x + Math.cos(v.yaw) * 4, NaN, v.pos.z - Math.sin(v.yaw) * 4, v.yaw);
    G.debug.settle(20000);
    G.debug.advance(0.5, { render: false });
    const ia = v.getInteractions(G.player) || [];
    const hasHail = ia.some((i) => i.id === 'taxi_hail');
    const ok = G.transit.taxi.hail(v);
    G.debug.advance(2, { render: false });
    const T = G.transit.taxi;
    if (T.panel && T.panel.close) T.panel.close();
    // a destination 500–1600 m away
    const ds = T.destinations().filter((d) => d.d > 500 && d.d < 1600);
    const dest = ds[0];
    const money0 = G.economy.money;
    if (dest) T.go(dest, false, true);
    window.__trn.taxi = { v, dest, money0 };
    return { ok, hasHail, inTaxi: G.player.vehicle === v, passenger: G.player.vehicle === v && v.driver !== G.player, dest: dest ? dest.name : null, phase: T.ride ? T.ride.phase : null };
  });
  h.log('taxi', JSON.stringify(taxi));
  h.assert(taxi.hasHail, 'a free taxi offers タクシーに乗る');
  h.assert(taxi.ok && taxi.inTaxi && taxi.passenger, 'hailing seats the player as a passenger');
  h.assert(!!taxi.dest, 'taxi destination list has a POI 0.5–1.6 km away');
  let taxiDone = null;
  for (let i = 0; i < 12 && !taxiDone; i++) {
    taxiDone = await h.evalG((G) => {
      G.debug.advance(5, { render: false });
      const T = G.transit.taxi;
      const t = window.__trn.taxi;
      if (!window.__trn.ev.includes('taxi:arrive')) return null;
      return { paid: t.money0 - G.economy.money, d: Math.hypot(t.v.pos.x - t.dest.x, t.v.pos.z - t.dest.z), skipped: window.__trn.ev.includes('taxi:skip'), phase: T.ride ? T.ride.phase : null };
    });
  }
  h.log('taxi arrive', JSON.stringify(taxiDone));
  h.assert(!!taxiDone, 'the taxi (skip) arrives at the destination');
  h.assert(taxiDone && taxiDone.paid >= 500, 'fare charged on arrival (¥' + (taxiDone && taxiDone.paid) + ')');
  h.assert(taxiDone && taxiDone.d < 140, 'taxi stopped near the destination (' + (taxiDone && Math.round(taxiDone.d)) + ' m)');
  const taxiOut = await h.evalG((G) => {
    G.debug.advance(6, { render: false });
    return { onFoot: !G.player.vehicle, ride: !!G.transit.taxi.ride };
  });
  h.assert(taxiOut.onFoot && !taxiOut.ride, 'player gets out after the ride and the ride ends');

  // ---- bus -----------------------------------------------------------------------------------------
  const bus = await h.evalG((G) => {
    const B = G.transit.bus;
    B.build();
    if (!B.lines.length) return { ok: false };
    const line = B.lines[0];
    const st = line.stops[0];
    G.player.teleport(st.x + 25, NaN, st.z + 25, 0);
    G.debug.settle(20000);
    const v = B.spawn(0, 0, { back: 70, keep: true });
    window.__trn.bus = { v, st, stops0: window.__trn.ev.filter((e) => e === 'bus:stop').length };
    return { ok: !!v, lines: B.lines.length, stops: line.stops.length };
  });
  h.assert(bus.ok && bus.lines >= 1 && bus.stops >= 3, 'bus lines built from bus stops (' + bus.lines + ' lines)');
  let busStop = null;
  for (let i = 0; i < 10 && !busStop; i++) {
    busStop = await h.evalG((G) => {
      G.debug.advance(5, { render: false });
      const b = window.__trn.bus;
      const n = window.__trn.ev.filter((e) => e === 'bus:stop').length;
      if (n <= b.stops0) return null;
      return { d: Math.hypot(b.v.pos.x - b.st.ax, b.v.pos.z - b.st.az), speed: b.v.speed || 0 };
    });
  }
  h.log('bus stop', JSON.stringify(busStop));
  h.assert(!!busStop, 'the bus reaches its stop and dwells');
  h.assert(busStop && busStop.d < 25 && busStop.speed < 1.5, 'bus stands at the stop (' + (busStop && busStop.d.toFixed(1)) + ' m)');
  let busGo = null;
  for (let i = 0; i < 8 && !busGo; i++) {
    busGo = await h.evalG((G) => {
      G.debug.advance(4, { render: false });
      const b = window.__trn.bus;
      const d = Math.hypot(b.v.pos.x - b.st.ax, b.v.pos.z - b.st.az);
      return d > 30 ? { d } : null;
    });
  }
  if (!busGo) {
    const diag = await h.evalG((G) => {
      const b = window.__trn.bus;
      const ai = b.v.ai || null;
      return { d: +Math.hypot(b.v.pos.x - b.st.ax, b.v.pos.z - b.st.az).toFixed(1), speed: +(b.v.speed || 0).toFixed(2), alive: b.v.alive !== false, mode: ai ? ai.mode : null, state: ai ? ai.state || ai.wait || null : null, why: ai ? ai.yieldWhy || '' : '', arrived: ai ? !!ai.arrived : null, t: ai ? [ai.blockedT, ai.stuckT, ai.waitT, ai.holdT].map((n) => +(+n || 0).toFixed(1)) : null, vmode: b.v.mode || null, bus: G.transit.stats().bus,
        near: (G.vehicles.list || []).filter((o) => o !== b.v && Math.hypot(o.pos.x - b.v.pos.x, o.pos.z - b.v.pos.z) < 30).map((o) => [o.def && o.def.id, +(o.pos.x - b.v.pos.x).toFixed(1), +(o.pos.z - b.v.pos.z).toFixed(1), o.ai ? o.ai.mode : 'noai', o.wrecked ? 'wreck' : '']),
        body: b.v.body ? { sleeping: b.v.body.isSleeping && b.v.body.isSleeping(), enabled: b.v.body.isEnabled && b.v.body.isEnabled(), type: b.v.body.bodyType && b.v.body.bodyType(), lv: b.v.body.linvel && [b.v.body.linvel().x, b.v.body.linvel().y, b.v.body.linvel().z].map((n) => +n.toFixed(2)), y: +b.v.body.translation().y.toFixed(2), gy: +G.world.groundAt(b.v.pos.x, b.v.pos.z).toFixed(2) } : null,
        ahead: [0.4, 1.0, 1.8].map((hh) => {
          const fx = Math.sin(b.v.yaw || 0), fz = Math.cos(b.v.yaw || 0);
          const hit = G.physics.raycast({ x: b.v.pos.x + fx * 5.6, y: b.v.pos.y + hh, z: b.v.pos.z + fz * 5.6 }, { x: fx, y: 0, z: fz }, 8);
          const e = hit && hit.collider ? G.physics.entityOf(hit.collider) : null;
          return hit ? [+(hit.distance !== undefined ? hit.distance : hit.toi || 0).toFixed(1), e ? (e.type || '?') + ':' + (e.kind || e.name || (e.def && e.def.id) || '') : 'static'] : null;
        }),
        thr: b.v.controls ? [b.v.controls.throttle, b.v.controls.brake, b.v.controls.handbrake].map((n) => +(+n || 0).toFixed(2)) : null,
        pl: [+(G.player.pos.x - b.v.pos.x).toFixed(1), +(G.player.pos.z - b.v.pos.z).toFixed(1)], yaw: +(b.v.yaw || 0).toFixed(2), stopRel: [+(b.st.ax - b.v.pos.x).toFixed(1), +(b.st.az - b.v.pos.z).toFixed(1)] };
    });
    h.log('bus stuck', JSON.stringify(diag));
  }
  h.assert(!!busGo, 'the bus closes its doors and drives on');

  // ---- monorail --------------------------------------------------------------------------------------
  const rail = await h.evalG((G) => {
    G.traffic.clear();
    const R = G.transit.rail;
    R.setEnabled(true);
    const t = R.trains[0];
    if (!t) return { ok: false, stats: R.stats() };
    // wait at the station the train dwells at, then board mid-dwell
    const st = t.at || R.stations[0];
    G.player.teleport(st.x + Math.cos(st.yaw) * 20, NaN, st.z - Math.sin(st.yaw) * 20, 0);
    G.debug.settle(20000);
    G.debug.advance(0.2, { render: false }); // let the ground-snapping teleport land first
    if (t.state !== 'dwell') return { ok: false, state: t.state };
    t.t = 3;
    const ok = R.board(t, false);
    G.debug.advance(0.5, { render: false });
    window.__trn.rail = { t, st, arrived: null };
    G.events.on('rail:arrive', (e) => {
      if (e && e.train === t && !window.__trn.rail.arrived) window.__trn.rail.arrived = e.station ? e.station.name : '?';
    });
    return { ok, riding: R.riding(t), stations: R.stations.length, len: Math.round(R.line.path.length) };
  });
  h.log('rail', JSON.stringify(rail));
  h.assert(rail.ok && rail.stations >= 4, 'monorail line with ' + rail.stations + ' stations (' + rail.len + ' m)');
  h.assert(rail.riding === 'inside', 'player boards the train');
  let railRun = null;
  for (let i = 0; i < 8 && !railRun; i++) {
    railRun = await h.evalG((G) => {
      G.debug.advance(4, { render: false });
      const { t } = window.__trn.rail;
      return t.state === 'run' && t.v > 12 ? { v: t.v, riding: G.transit.rail.riding(t) } : null;
    });
  }
  h.log('rail run', JSON.stringify(railRun));
  h.assert(!!railRun && railRun.riding === 'inside', 'the player stays inside the moving train');
  // roof: train surfing
  const roof = await h.evalG((G) => {
    const { t } = window.__trn.rail;
    const c = t.cars[2];
    G.player.teleport(c.x, c.y + 3.5, c.z, c.yaw);
    G.debug.advance(5, { render: false });
    const r1 = G.transit.rail.riding(t);
    const dy = G.player.pos.y - t.cars[2].y;
    return { r1, dy, v: t.v };
  });
  h.log('rail roof', JSON.stringify(roof));
  h.assert(roof.r1 === 'roof' && roof.v > 8, 'player rides on the roof of the moving train (' + roof.v.toFixed(1) + ' m/s)');
  let railArr = null;
  for (let i = 0; i < 44 && !railArr; i++) {
    railArr = await h.evalG((G) => {
      G.debug.advance(5, { render: false });
      const r = window.__trn.rail;
      if (!r.arrived) return null;
      const t = r.t;
      return { state: t.state, v: t.v, at: t.at ? t.at.name : null, front: t.s, stop: t.at ? t.at.stopS : null, riding: G.transit.rail.riding(t) };
    });
  }
  h.log('rail arrive', JSON.stringify(railArr));
  h.assert(!!railArr && railArr.state === 'dwell' && railArr.v < 0.5, 'the train stops at the next station');
  h.assert(railArr && Math.abs(railArr.front - railArr.stop) < 3, 'the train stops at the platform mark');
  h.assert(railArr && railArr.riding === 'roof', 'the roof rider arrived with the train');

  // ---- air -------------------------------------------------------------------------------------------
  const air0 = await h.evalG((G) => {
    G.player.teleport(G.world.spawnPoint.x, NaN, G.world.spawnPoint.z, 0);
    const A = G.transit.air;
    A.setEnabled(true);
    G.debug.advance(0.2, { render: false });
    const ok = A.forceArrival(1);
    A.timeScale = 8;
    return { ok, stats: A.stats() };
  });
  h.log('air', JSON.stringify(air0.stats));
  h.assert(air0.ok, 'an airliner starts its approach');
  let landed = null;
  for (let i = 0; i < 12 && !landed; i++) {
    landed = await h.evalG((G) => {
      G.debug.advance(5, { render: false });
      const ev = window.__trn.ev;
      return ev.includes('air:land') && ev.includes('air:park') ? G.transit.air.stats() : null;
    });
  }
  h.log('air landed', JSON.stringify(landed));
  h.assert(!!landed, 'the airliner lands, rolls out, taxis and parks');
  const dep = await h.evalG((G) => G.transit.air.forceDeparture(0) || G.transit.air.forceDeparture(1));
  h.assert(dep, 'a parked airliner is cleared for departure');
  let took = null;
  for (let i = 0; i < 20 && !took; i++) {
    took = await h.evalG((G) => {
      G.debug.advance(5, { render: false });
      return window.__trn.ev.includes('air:takeoff') ? G.transit.air.stats() : null;
    });
  }
  h.log('air takeoff', JSON.stringify(took));
  h.assert(!!took, 'the airliner pushes back, taxis, lines up and takes off');
  await h.evalG((G) => (G.transit.air.timeScale = 1));

  // ---- sea -------------------------------------------------------------------------------------------
  const sea = await h.evalG((G) => {
    const S = G.transit.sea;
    S.setEnabled(true);
    S.build(true);
    const W = G.world;
    let bad = 0;
    let n = 0;
    const o = { x: 0, y: 0, z: 0 };
    for (const l of S.lanes) {
      for (let s = 0; s < l.path.length; s += 25) {
        l.path.sample(s, o);
        n++;
        if (!W.isWater(o.x, o.z) || W.waterLevelAt(o.x, o.z) - W.heightAt(o.x, o.z) < 3) bad++;
      }
    }
    const f = S.ferry;
    let fbad = 0;
    if (f) {
      for (let s = 0; s < f.path.length; s += 25) {
        f.path.sample(s, o);
        if (!W.isWater(o.x, o.z) || W.waterLevelAt(o.x, o.z) - W.heightAt(o.x, o.z) < 4) fbad++;
      }
    }
    // landmark structures in the water: the container quay, its causeway (lot x 86..112, 240 m
    // from the quay's -z edge) and the piers — footprints from G.landmarks.list, no margin
    const rects = [];
    for (const r of G.landmarks.list || []) {
      const c = Math.cos(r.yaw || 0);
      const sn = Math.sin(r.yaw || 0);
      if (r.type === 'container_port') {
        rects.push({ t: 'quay', cx: r.cx, cz: r.cz, c, s: sn, x0: -r.w / 2, x1: r.w / 2, z0: -r.d / 2, z1: r.d / 2 });
        rects.push({ t: 'causeway', cx: r.cx, cz: r.cz, c, s: sn, x0: 86, x1: 112, z0: -r.d / 2 - 240, z1: -r.d / 2 });
      } else if (r.type === 'pier' || r.type === 'marina' || r.type === 'boat_dock' || r.type === 'isle_pier') rects.push({ t: 'pier', cx: r.cx, cz: r.cz, c, s: sn, x0: -r.w / 2, x1: r.w / 2, z0: -r.d / 2, z1: r.d / 2 });
    }
    const inside = (x, z, big) => {
      for (const q of rects) {
        if (big && q.t === 'pier') continue;
        const dx = x - q.cx;
        const dz = z - q.cz;
        const lx = dx * q.c - dz * q.s;
        const lz = dx * q.s + dz * q.c;
        if (lx >= q.x0 && lx <= q.x1 && lz >= q.z0 && lz <= q.z1) return q.t;
      }
      return null;
    };
    const cross = [];
    let minClear = 1e9;
    const quay = rects.find((q) => q.t === 'quay');
    for (const l of S.lanes) {
      for (let s = 0; s < l.path.length; s += 6) {
        l.path.sample(s, o);
        const t = inside(o.x, o.z, false);
        if (t) cross.push(l.kind + ':' + t);
        if (quay) minClear = Math.min(minClear, Math.hypot(o.x - quay.cx, o.z - quay.cz));
      }
    }
    const fcross = [];
    if (f) {
      for (let s = 0; s < f.path.length; s += 6) {
        f.path.sample(s, o);
        const t = inside(o.x, o.z, true);
        if (t) fcross.push(t + '@' + Math.round(s));
      }
    }
    return { lanes: S.lanes.length, n, bad, ferry: !!f, flen: f ? Math.round(f.path.length) : 0, fbad, rects: rects.map((q) => q.t).join(','), cross: cross.slice(0, 6), fcross: fcross.slice(0, 6), quayDist: Math.round(minClear), api: typeof S.structureAt === 'function' && quay ? !!S.structureAt(quay.cx, quay.cz) : null };
  });
  h.log('sea', JSON.stringify(sea));
  h.assert(/quay/.test(sea.rects) && /causeway/.test(sea.rects), 'the container quay and its causeway are known landmark footprints (' + sea.rects + ')');
  h.assert(sea.cross.length === 0, 'boat lanes keep clear of the quay, the causeway and the piers (' + sea.cross.join(' ') + ')');
  h.assert(sea.fcross.length === 0, 'the ferry route keeps clear of the quay and the causeway (' + sea.fcross.join(' ') + ')');
  h.assert(sea.api === true, 'G.transit.sea.structureAt() knows the quay');
  h.assert(sea.lanes >= 1 && sea.bad === 0, 'boat lanes stay on deep water (' + sea.n + ' samples)');
  h.assert(sea.ferry && sea.fbad === 0, 'the ferry route stays on water (' + sea.flen + ' m)');
  const boats = await h.evalG((G) => {
    const S = G.transit.sea;
    const lane = S.lanes[0];
    G.player.teleport(lane.cx + lane.r + 120, NaN, lane.cz, 0);
    for (let i = 0; i < 4; i++) G.debug.advance(3, { render: false });
    const W = G.world;
    const onWater = S.boats.filter((b) => b.lane === lane).every((b) => W.isWater(b.x, b.z));
    const real = S.boats.filter((b) => b.lane === lane && b.vehicle).length;
    const inLane = S.boats.filter((b) => b.lane === lane && b.vehicle).every((b) => lane.path.nearest(b.vehicle.pos.x, b.vehicle.pos.z, { s: 0, d: 0 }).d < 30);
    return { onWater, real, inLane };
  });
  h.log('boats', JSON.stringify(boats));
  h.assert(boats.onWater && boats.real >= 1 && boats.inLane, 'boats near the player are real vehicles following their lane');
  const ferry = await h.evalG((G) => {
    const S = G.transit.sea;
    const f = S.ferry;
    const br = f.berths[f.at];
    G.player.teleport(br.tip.land.x, NaN, br.tip.land.z, 0);
    G.debug.settle(20000);
    G.debug.advance(0.5, { render: false });
    f.state = 'dock';
    f.t = 6;
    const money0 = G.economy.money;
    const ok = S.board();
    G.debug.advance(1, { render: false });
    return { ok, on: S.onFerry(), paid: money0 - G.economy.money };
  });
  h.assert(ferry.ok && ferry.on && ferry.paid === 300, 'boarding the ferry (¥300) puts the player on the deck');
  const sail = await h.evalG((G) => {
    const S = G.transit.sea;
    const f = S.ferry;
    for (let i = 0; i < 6; i++) G.debug.advance(4, { render: false });
    return { state: f.state, v: f.v, on: S.onFerry(), dy: G.player.pos.y - f.y };
  });
  h.log('ferry sail', JSON.stringify(sail));
  h.assert(sail.state === 'sail' && sail.v > 3 && sail.on, 'the ferry sails with the player on board');
  const skip = await h.evalG((G) => {
    const S = G.transit.sea;
    const ok = S.skip();
    G.debug.advance(1, { render: false });
    return { ok, on: S.onFerry() };
  });
  h.assert(skip.ok && skip.on, 'ferry skip keeps the player on board');
  let farr = null;
  for (let i = 0; i < 12 && !farr; i++) {
    farr = await h.evalG((G) => {
      G.debug.advance(5, { render: false });
      return window.__trn.ev.includes('ferry:arrive') ? { on: G.transit.sea.onFerry(), state: G.transit.sea.ferry.state } : null;
    });
  }
  h.assert(!!farr && farr.on && farr.state === 'dock', 'the ferry docks at the other side with the player on board');
  const off = await h.evalG((G) => ({ ok: G.transit.sea.alight(), on: G.transit.sea.onFerry() }));
  h.assert(off.ok && !off.on, 'alighting puts the player back on the dock');

  // ---- an ambient helicopter can be shot down ------------------------------------------------------------
  const shot = await h.evalG((G) => {
    const A = G.transit.air;
    A.setEnabled(true);
    G.debug.advance(0.3, { render: false });
    const c = A.helis.find((x) => x.modelId === 'news_heli') || A.helis[0];
    if (!c) return null;
    const p = G.player;
    // bring it over the player (ambient helis roam the whole island)
    c.x = p.pos.x + 30;
    c.z = p.pos.z + 40;
    c.y = p.pos.y + 45;
    c.vx = 0;
    c.vz = 0;
    c.phase = 'cruise';
    c.wp = null;
    const L = (window.__air = { crash: 0, by: null, dmg: 0 });
    G.events.on('air:crash', (e) => {
      L.crash++;
      L.by = e.instigator === G.player;
    });
    G.events.on('damage', (e) => {
      if (e.target && e.target.craft === c) L.dmg += e.amount || 0;
    });
    G.debug.advance(0.4, { render: false });
    const res = { hp0: c.hp, max: c.maxHp, body: !!c.hit, ent: !!(c.hitEnt && typeof c.hitEnt.takeDamage === 'function'), registered: !!(c.hitEnt && G.entities.byType('structure').has(c.hitEnt)) };
    // real bullets: the player's rifle, aimed at the hit body
    G.debug.give('rifle', 1);
    G.inventory.addAmmo('rifle', 400);
    G.inventory.equip('rifle');
    const o = { x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z };
    let shots = 0;
    let smoked = 0;
    let lvl1 = false;
    for (let i = 0; i < 60 && !c.burnt; i++) {
      const d = { x: c.x - o.x, y: c.y + 1.3 - o.y, z: c.z - o.z };
      const l = Math.hypot(d.x, d.y, d.z);
      G.combat.fire(p, 'rifle', o, { x: d.x / l, y: d.y / l, z: d.z / l }, { spread: 0 });
      shots++;
      G.debug.advance(0.12, { render: false });
      A.update(0.12);
      if (c.smokeLvl >= 1) lvl1 = true;
      if (c.smokeLvl > smoked) smoked = c.smokeLvl;
      if (i === 2) res.hpAfter3 = c.hp;
    }
    res.shots = shots;
    res.smoked = smoked;
    res.lvl1 = lvl1;
    res.burnt = c.burnt;
    res.phase = c.phase;
    res.crash = L.crash;
    res.by = L.by;
    res.dmg = Math.round(L.dmg);
    res.bodyAfter = !!c.hit;
    // it falls and hits the ground
    const y0 = c.y;
    let t = 0;
    while (t < 14 && c.phase === 'falling') {
      G.debug.advance(0.25, { render: false });
      t += 0.25;
    }
    res.fell = +(y0 - c.y).toFixed(1);
    res.end = c.phase;
    res.level = G.police.level;
    G.police.clear();
    A._reset(c);
    A.update(0.1);
    res.reset = { hp: c.hp, burnt: c.burnt, smoke: c.smokeLvl };
    return res;
  });
  h.log('ambient heli', JSON.stringify(shot));
  h.assert(shot && shot.body && shot.ent && shot.registered, 'an ambient helicopter near the player carries a hit body + a damageable entity');
  h.assert(shot.hpAfter3 < shot.hp0, 'rifle bullets damage it through G.combat (' + shot.hp0 + ' → ' + shot.hpAfter3 + ' after 3 shots)');
  h.assert(shot.smoked >= 1, 'a damaged helicopter trails smoke (level ' + shot.smoked + ')');
  h.assert(shot.burnt && shot.crash === 1 && shot.by === true, 'at 0 health it crashes, air:crash names the player (' + shot.shots + ' shots)');
  h.assert(!shot.bodyAfter && shot.fell > 20 && shot.end === 'wreck', 'the shot-down helicopter falls ' + shot.fell + ' m and ends as a wreck');
  h.assert(shot.reset.hp === shot.max && !shot.reset.burnt && shot.reset.smoke === 0, 'a recycled craft is whole again');

  // ---- cleanup -----------------------------------------------------------------------------------------
  const far = await h.evalG((G) => {
    // far from the airport, the ferry, the boat lanes and the monorail: the spawn point's farthest corner
    const sp = G.world.spawnPoint;
    G.player.teleport(sp.x, NaN, sp.z, 0);
    G.debug.settle(20000);
    for (let i = 0; i < 4; i++) G.debug.advance(1, { render: false });
    const S = G.transit.sea;
    const A = G.transit.air;
    return {
      realBoats: S.boats.filter((b) => b.vehicle && Math.hypot(b.x - sp.x, b.z - sp.z) > 2100).length,
      ferryBody: !!(S.ferry && S.ferry.body && Math.hypot(S.ferry.x - sp.x, S.ferry.z - sp.z) > 400),
      linerBodies: A.liners.filter((c) => c.body && Math.hypot(c.x - sp.x, c.z - sp.z) > 400).length,
    };
  });
  h.log('far', JSON.stringify(far));
  h.assert(far.realBoats === 0 && !far.ferryBody && far.linerBodies === 0, 'far boats / ferry / airliner bodies are released after teleporting away');
  const end = await h.evalG((G) => {
    G.transit.setAmbient(false);
    G.traffic.clear();
    G.debug.advance(0.5, { render: false });
    const st = G.transit.stats();
    const kept = G.vehicles.list.filter((v) => v._trfKeep).length;
    return { st, kept, nav: st.navLights, errors: G.debug.errors.length };
  });
  h.log('end', JSON.stringify(end.st));
  h.assert(end.kept === 0, 'no transit-held vehicles remain');
  h.assert(end.st.bus.buses === 0 && !end.st.taxi.ride, 'no buses / taxi ride remain');
  h.assert(end.st.air.liners.length === 0 && end.st.sea.boats === 0, 'no aircraft / boats remain after clear');
  h.assert(end.st.rail.bodies === 0 && end.st.rail.visible === 0, 'trains hidden and bodies released');
  h.assert(end.errors === base.errors, 'no runtime errors (' + (end.errors - base.errors) + ' new)');
  await h.evalG((G) => {
    if (G.player.state !== 'foot') G.player.respawn();
  });
};

function G_ok(b) {
  return b && Number.isFinite(b.money);
}
