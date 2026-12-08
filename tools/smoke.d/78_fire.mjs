// Fire + destruction scenario (combat module, stage 2 — docs/api/combat.md):
// ignite → spreads on grass → rain puts it out; pools on asphalt burn but never spread; the
// extinguish API (instant and accumulated); entity ignition; a lit fuel trail runs to a leaking
// car and blows it up; registered glass / props / pre-fractured structures break with events and
// a bounded debris pool; everything is cleaned up after a teleport.

export const timeout = 420;

export default async (page, h) => {
  const t0 = Date.now();
  // ---- stage A: a meadow ------------------------------------------------------------------------
  const stage = await h.evalG((G) => {
    G.debug.seedRandom(78);
    const W = G.world;
    const grassAll = (x, z, r) => {
      for (let dx = -r; dx <= r; dx += 6) for (let dz = -r; dz <= r; dz += 6) if (W.surfaceAt(x + dx, z + dz) !== 'grass' || W.isWater(x + dx, z + dz)) return false;
      return true;
    };
    let spot = grassAll(-3500, 2234, 24) ? { x: -3500, z: 2234 } : null;
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 6000 && !spot; i++) {
      const x = (rnd() - 0.5) * 9000;
      const z = (rnd() - 0.5) * 7000;
      const b = W.biomeAt(x, z);
      if ((b === 'farmland' || b === 'forest' || b === 'park') && grassAll(x, z, 24) && G.vegetation.densityAt(x, z) < 0.3) spot = { x, z };
    }
    if (!spot) return null;
    G.debug.teleport(spot.x, spot.z);
    G.weather.set('clear', { instant: true });
    const p = G.player;
    if (p.state !== 'foot') p.setState('foot');
    p.teleport(spot.x - 22, NaN, spot.z + 22);
    if (p.setInvincible) p.setInvincible(true);
    G.fire.clear(true);
    const L = (window.__fr = { start: 0, out: 0, stim: 0, breaks: [], explosions: 0, alarm: 0, vandal: 0 });
    G.events.on('fire:start', (e) => {
      L.start++;
      L.lastStart = !!(e.fire && e.fire.type === 'fire' && e.pos && Number.isFinite(e.pos.x));
    });
    G.events.on('fire:out', () => L.out++);
    G.events.on('stimulus', (e) => {
      if (e.kind === 'fire') L.stim++;
      if (e.kind === 'alarm') L.alarm++;
      if (e.kind === 'vandalism') L.vandal++;
    });
    G.events.on('prop:break', (e) => L.breaks.push({ kind: e.kind, material: e.material, hasPos: !!e.pos }));
    G.events.on('explosion', () => L.explosions++);
    return { x: spot.x, z: spot.z, y: W.groundAt(spot.x, spot.z), cap: G.fire.cap, fuel: G.fire.fuelAt(spot.x, spot.z), risk: G.fire.risk(spot.x, spot.z), surface: W.surfaceAt(spot.x, spot.z) };
  });
  h.assert(stage, 'found a meadow for the fire test');
  h.assert(stage.fuel > 0.2, 'grass has fuel (' + stage.fuel + ')');
  h.assert(stage.risk > 0.2 && stage.risk <= 1, 'dry-weather wildfire risk in a green biome (' + stage.risk + ')');
  await h.settle(15000);

  // ---- ignite → spread ---------------------------------------------------------------------------
  const ign = await h.evalG((G, s) => {
    // spreading is stochastic: fix the random sequence at the moment of ignition, whatever the
    // settle above (and earlier scenarios) consumed
    G.debug.seedRandom(7802);
    const f = G.fire.ignite({ x: s.x, y: s.y, z: s.z }, { size: 1, instigator: G.player });
    const again = G.fire.ignite({ x: s.x + 1.5, y: s.y, z: s.z }, { size: 1 });
    return { ok: !!f && f.type === 'fire' && f.alive, same: f === again, listed: G.fire.list.indexOf(f) >= 0, at: G.fire.at({ x: s.x, y: s.y, z: s.z }, 1), far: G.fire.at({ x: s.x + 60, y: s.y, z: s.z }, 5), cells: G.fire.cellCount, start: window.__fr.start, payload: window.__fr.lastStart, registered: G.entities.byType('fire').has(f) };
  }, stage);
  h.assert(ign.ok && ign.listed && ign.registered, 'ignite(pos) returns a live registered fire entity');
  h.assert(ign.same, 'a fire lit next to a burning one joins it');
  h.assert(ign.start === 1 && ign.payload, 'fire:start emitted once with {fire, pos}');
  h.assert(ign.at && !ign.far, 'G.fire.at() answers by distance');
  await h.advance(14, { render: false });
  const spread = await h.evalG((G, s) => {
    const st = G.fire.stats();
    let maxD = 0;
    for (const c of G.fire.cells) maxD = Math.max(maxD, Math.hypot(c.x - s.x, c.z - s.z));
    const hot = G.fire.cells.reduce((a, c) => (c.heat > a.heat ? c : a), G.fire.cells[0]);
    // how far the burning front reaches down / up the wind from where it was lit
    const wd = G.weather.windDir;
    const wz = wd.z !== undefined ? wd.z : wd.y;
    let down = 0;
    let up = 0;
    for (const c of G.fire.cells) {
      const a = (c.x - s.x) * wd.x + (c.z - s.z) * wz;
      if (a > down) down = a;
      if (-a > up) up = -a;
    }
    return { st, maxD, down, up, wind: G.weather.windSpeed, heat: hot ? G.fire.heatAt({ x: hot.x, y: hot.y + 0.5, z: hot.z }) : 0, stim: window.__fr.stim, burntOrigin: G.fire.fuelAt(s.x, s.z) };
  }, stage);
  h.log('grass fire after 14 s: ' + JSON.stringify(spread.st) + ' downwind ' + spread.down.toFixed(1) + ' m / upwind ' + spread.up.toFixed(1) + ' m');
  h.assert(spread.st.cells >= 8, 'the grass fire spread (' + spread.st.cells + ' cells)');
  h.assert(spread.st.cells <= stage.cap, 'active cells stay under the quality cap (' + spread.st.cells + ' ≤ ' + stage.cap + ')');
  h.assert(spread.st.hearths === 1, 'one fire entity owns the whole burning area');
  h.assert(spread.maxD > 5 && spread.maxD < 60, 'the front moved a believable distance (' + spread.maxD.toFixed(1) + ' m in 14 s)');
  h.assert(spread.heat > 0.3, 'heatAt() inside the flames (' + spread.heat + ')');
  h.assert(spread.stim >= 3, "periodic 'fire' stimuli (" + spread.stim + ')');
  h.assert(spread.st.flames > 0 && spread.st.flames <= spread.st.flameCap, 'flame instances within their buffer');
  h.assert(spread.st.simMs < 2, 'fire simulation cost ' + spread.st.simMs.toFixed(3) + ' ms / tick');
  h.assert(spread.wind < 1.5 || spread.down > spread.up, 'the front runs further downwind (' + spread.down.toFixed(1) + ' m) than upwind (' + spread.up.toFixed(1) + ' m) at ' + spread.wind.toFixed(1) + ' m/s');

  // ---- entity ignition + extinguish(entity) ---------------------------------------------------------
  const ent = await h.evalG((G, s) => {
    const n = G.debug.spawnNpc({ pos: { x: s.x - 20, y: NaN, z: s.z + 14 } });
    if (!n) return null;
    const hp = n.health;
    const f = G.fire.ignite(n, { instigator: G.player });
    G.debug.advance(2.2, { render: false });
    const mid = { onFire: n.onFire, hurt: n.health < hp, fire: !!f && f.target === n && f.alive, follows: f ? Math.hypot(f.pos.x - n.pos.x, f.pos.z - n.pos.z) < 0.5 : false };
    const put = G.fire.extinguish(n);
    const res = { mid, put, onFire: n.onFire, fireAlive: f ? f.alive : null };
    if (G.npcs && G.npcs.despawn) G.npcs.despawn(n);
    return res;
  }, stage);
  h.assert(ent, 'spawned an NPC');
  h.assert(ent.mid.fire && ent.mid.follows, 'ignite(entity) → a fire entity that follows it');
  h.assert(ent.mid.hurt, 'a burning NPC takes damage');
  h.assert(ent.put >= 1 && !ent.onFire && ent.fireAlive === false, 'extinguish(entity) puts it out');

  // ---- rain extinguishes --------------------------------------------------------------------------
  const before = await h.evalG((G) => {
    // the first cells burn out behind the front and leave charred ground
    for (let i = 0; i < 16 && G.fire.stats().chars === 0; i++) G.debug.advance(1, { render: false });
    const chars = G.fire.stats().chars;
    G.weather.set('rain', { instant: true });
    return { cells: G.fire.cellCount, rain: G.weather.rainIntensity, chars };
  });
  h.assert(before.cells > 0, 'still burning before the rain');
  h.assert(before.chars > 0, 'burnt-out cells leave charred ground (' + before.chars + ' patches)');
  let rained = null;
  for (let i = 0; i < 10; i++) {
    await h.advance(4, { render: false });
    rained = await h.evalG((G) => ({ cells: G.fire.cellCount, fires: G.fire.list.length, out: window.__fr.out, rain: G.weather.rainIntensity, risk: G.fire.risk(G.player.pos.x, G.player.pos.z), what: G.fire.list.map((f) => (f.ground ? 'ground:' + f.cells : (f.target ? f.target.type + '/' + f.target.kind : '?') + ':' + Math.round(f.age))) }));
    if (rained.cells === 0 && rained.fires === 0) break;
  }
  h.log('rain: ' + JSON.stringify(rained) + ' (cells before ' + before.cells + ')');
  h.assert(rained.cells === 0 && rained.fires === 0, 'rain put the wildfire out');
  h.assert(rained.out >= 2, 'fire:out emitted (npc fire + ground fire)');
  h.assert(rained.risk < 0.15, 'wildfire risk is low in the rain (' + rained.risk + ')');

  // ---- extinguish(pos, r, strength) -----------------------------------------------------------------
  const ext = await h.evalG((G, s) => {
    G.weather.set('clear', { instant: true });
    G.weather.wetness = 0;
    G.fire.clear(true);
    G.debug.advance(0.2, { render: false });
    const a = { x: s.x - 14, y: NaN, z: s.z - 14 };
    const b = { x: s.x + 14, y: NaN, z: s.z + 14 };
    const fa = G.fire.ignite(a, { size: 1.6 });
    const fb = G.fire.ignite(b, { size: 1 });
    G.debug.advance(1.5, { render: false });
    const res = { two: fa && fb && fa !== fb, cells0: G.fire.cellCount };
    res.nA = G.fire.extinguish(a, 4);
    res.aOut = !G.fire.at(a, 2);
    res.bStill = G.fire.at(b, 1);
    res.soft1 = G.fire.extinguish(b, 3, 0.45);
    res.bAfter1 = G.fire.at(b, 1);
    res.soft2 = G.fire.extinguish(b, 3, 0.45) + G.fire.extinguish(b, 3, 0.45);
    res.bAfter3 = G.fire.at(b, 1);
    G.fire.ignite(b, { size: 1 });
    res.reignite = G.fire.cells.some((c) => c.kind === 1 && Math.hypot(c.x - b.x, c.z - b.z) < 1.6);
    G.fire.clear(true);
    return res;
  }, stage);
  h.assert(ext.two && ext.cells0 >= 6, 'two separate fires (' + ext.cells0 + ' cells)');
  h.assert(ext.nA >= 5 && ext.aOut && ext.bStill, 'extinguish(pos, r) kills what is in range only (' + ext.nA + ')');
  h.assert(ext.soft1 === 0 && ext.bAfter1, 'one weak dose (strength 0.45) does not put a fire out');
  h.assert(ext.soft2 >= 1 && !ext.bAfter3, 'three doses do');
  h.assert(!ext.reignite, 'soaked ground does not take as vegetation fire again right away');

  // ---- a fire truck on the scene hoses the flames -------------------------------------------------------
  const truck = await h.evalG((G, s) => {
    G.fire.clear(true);
    G.debug.advance(0.2, { render: false });
    const fx = s.x + 6;
    const fz = s.z - 16;
    G.fire.ignite({ x: fx, y: NaN, z: fz }, { size: 1.6 });
    G.debug.advance(8, { render: false });
    const c0 = G.fire.cellCount;
    // the truck pulls up ahead of the front, where the fire is NOW and heading (downwind): a
    // parked truck's monitor reaches 36 m, and a wind-driven front runs tens of metres in 8 s —
    // placed on the burnt side it would only watch the fire run away
    let cx = 0;
    let cz = 0;
    for (const c of G.fire.cells) {
      cx += c.x;
      cz += c.z;
    }
    const nc = Math.max(1, G.fire.cells.length);
    cx = G.fire.cells.length ? cx / nc : fx;
    cz = G.fire.cells.length ? cz / nc : fz;
    let reach = 0;
    for (const c of G.fire.cells) reach = Math.max(reach, Math.hypot(c.x - cx, c.z - cz));
    const wd = G.weather.windDir;
    const wz = wd.z !== undefined ? wd.z : wd.y;
    const back = Math.min(30, reach + 9);
    const tx = cx + wd.x * back;
    const tz = cz + wz * back;
    const v = G.vehicles.spawn('fire_truck', { pos: { x: tx, y: G.world.groundAt(tx, tz) + 1.2, z: tz }, yaw: Math.atan2(cx - tx, cz - tz) });
    let t = 0;
    while (t < 40 && G.fire.cellCount > 0) {
      G.debug.advance(0.5, { render: false });
      t += 0.5;
    }
    const res = { c0, t, cells: G.fire.cellCount, spawned: !!v, truckFire: v ? !!v.onFire : null };
    res.back = +back.toFixed(1);
    if (v && res.cells > 0) {
      const hearth = G.fire.list[0] || null;
      let dmin = 1e9;
      let dmax = 0;
      let sx = 0;
      let sz = 0;
      for (const c of G.fire.cells) {
        const d = Math.hypot(c.x - v.pos.x, c.z - v.pos.z);
        dmin = Math.min(dmin, d);
        dmax = Math.max(dmax, d);
        sx += c.x - v.pos.x;
        sz += c.z - v.pos.z;
      }
      res.diag = { sp: v.velocity ? Math.hypot(v.velocity.x, v.velocity.z).toFixed(2) : '-', dCentre: Math.hypot(v.pos.x - cx, v.pos.z - cz).toFixed(1), dmin: dmin.toFixed(1), dmax: dmax.toFixed(1), cNow: [sx / nc, sz / nc].map((n) => n.toFixed(1)), hearth: hearth ? [hearth.pos.x - v.pos.x, hearth.pos.z - v.pos.z, hearth.radius, hearth.cells, hearth.type].map((n) => String(n).slice(0, 6)) : null, wind: [wd.x, wz, G.weather.windSpeed].map((n) => n.toFixed(2)) };
    }
    if (v) G.vehicles.despawn(v);
    G.fire.clear(true);
    return res;
  }, stage);
  h.log('fire truck: ' + JSON.stringify(truck));
  h.assert(truck.spawned && truck.c0 >= 8, 'a fire is burning next to a fire truck (' + truck.c0 + ' cells)');
  h.assert(truck.cells === 0 && !truck.truckFire, 'the fire truck put it out with its monitor (' + truck.t + ' s)');

  // ---- stage B: asphalt (the runway) ------------------------------------------------------------------
  const road = await h.evalG((G) => {
    const R = G.world.sites && G.world.sites.runway;
    if (!R) return null;
    const X0 = R.x - Math.sin(R.yaw) * 260;
    const Z0 = R.z - Math.cos(R.yaw) * 260;
    G.debug.teleport(X0, Z0);
    G.player.teleport(X0, NaN, Z0, R.yaw);
    G.debug.advance(0.3, { render: false });
    const fx = Math.sin(R.yaw);
    const fz = Math.cos(R.yaw);
    window.__rw = { X0, Z0, fx, fz, y: G.player.pos.y, at: (d, side = 0) => ({ x: X0 + fx * d - fz * side, y: G.player.pos.y, z: Z0 + fz * d + fx * side }) };
    const p = window.__rw.at(14);
    return { surface: G.world.surfaceAt(p.x, p.z), fuel: G.fire.fuelAt(p.x, p.z), fires: G.fire.list.length, debris: G.destruction.stats().bodies };
  });
  h.assert(road, 'runway site exists');
  h.assert(road.fuel === 0, 'no fuel on ' + road.surface);
  await h.settle(15000);
  const pool = await h.evalG((G) => {
    const p = window.__rw.at(14);
    const out0 = window.__fr.out;
    const f = G.fire.ignite(p, { size: 1.6, duration: 5, instigator: G.player });
    const c0 = G.fire.cellCount;
    G.debug.advance(2.4, { render: false });
    const c1 = G.fire.cellCount;
    const kinds = G.fire.cells.map((c) => c.kind);
    G.debug.advance(5, { render: false });
    return { ok: !!f, c0, c1, kinds, c2: G.fire.cellCount, alive: f.alive, out: window.__fr.out - out0 };
  });
  h.assert(pool.ok && pool.c0 === 5, 'a molotov-sized pool covers the cell and its 4 neighbours (' + pool.c0 + ')');
  h.assert(pool.c1 === pool.c0 && pool.kinds.every((k) => k === 0), 'fire does not spread on asphalt (' + pool.c1 + ' cells)');
  h.assert(pool.c2 === 0 && !pool.alive && pool.out === 1, 'the pool burns out after its duration and emits fire:out');

  // ---- fuel trail → leaking car explodes ---------------------------------------------------------------
  const trail = await h.evalG((G) => {
    const rw = window.__rw;
    const v = G.vehicles.spawn('sedan', { pos: rw.at(34, 3), yaw: 0 });
    G.debug.advance(0.5, { render: false });
    const leak = G.fire.leak(v, { instigator: G.player });
    G.debug.advance(0.3, { render: false });
    const a = rw.at(12, 3);
    const n = G.fire.trail(a, { x: v.pos.x, y: v.pos.y, z: v.pos.z });
    const st = G.fire.stats();
    const ex0 = window.__fr.explosions;
    const f = G.fire.spark(a, G.player);
    let t = 0;
    let reached = -1;
    while (t < 12 && !v.wrecked) {
      G.debug.advance(0.25, { render: false });
      t += 0.25;
      if (reached < 0 && G.fire.at(v.pos, 3)) reached = t;
    }
    window.__car = v;
    return { leak, leaking: G.fire.leaking(v), n, spills: st.spills, lit: !!f, reached, t, wrecked: v.wrecked, boom: window.__fr.explosions - ex0, cells: G.fire.cellCount };
  });
  h.log('fuel trail: ' + JSON.stringify(trail));
  h.assert(trail.leak && trail.n >= 12 && trail.spills >= 8, 'fuel leak + trail poured (' + trail.n + ' points, ' + trail.spills + ' cells)');
  h.assert(trail.lit, 'a spark lights the spilled fuel');
  h.assert(trail.reached > 0 && trail.reached <= 6, 'the flame runs along the 22 m trail to the car (' + trail.reached + ' s)');
  h.assert(trail.wrecked && trail.boom >= 1, 'the leaking car exploded (' + trail.t + ' s)');

  // ---- lightning starts a wildfire on dry land, never on wet ---------------------------------------------
  const bolt = await h.evalG((G, s) => {
    G.fire.clear(true);
    G.weather.set('clear', { instant: true });
    G.weather.wetness = 0;
    G.debug.advance(0.1, { render: false });
    const pl = G.player.pos;
    // an unburnt, dry spot with fuel within reach of the player
    let spot = null;
    for (let r = 20; r <= 300 && !spot; r += 20) {
      for (let a = 0; a < 6.28 && !spot; a += 0.4) {
        const x = pl.x + Math.cos(a) * r;
        const z = pl.z + Math.sin(a) * r;
        if (G.fire.fuelAt(x, z) > 0.25 && !G.world.isWater(x, z)) spot = { x, z };
      }
    }
    if (!spot) return { skipped: true };
    const dx = spot.x - pl.x;
    const dz = spot.z - pl.z;
    const dist = Math.hypot(dx, dz);
    const ev = { dir: { x: dx / dist, y: 0.6, z: dz / dist }, distance: dist };
    let tries = 0;
    while (tries < 12 && G.fire.cellCount === 0) {
      tries++;
      G.events.emit('weather:lightning', ev);
    }
    const lit = G.fire.at({ x: spot.x, y: G.world.groundAt(spot.x, spot.z), z: spot.z }, 3);
    const cells = G.fire.cellCount;
    G.fire.clear(true);
    return { tries, lit, cells, dist, chars: G.fire.stats().chars };
  }, stage);
  h.log('lightning: ' + JSON.stringify(bolt));
  h.assert(bolt.skipped || (bolt.lit && bolt.cells > 0), 'a lightning strike on dry grass starts a fire');
  h.assert(bolt.skipped || bolt.chars === 0, 'clear(true) wipes the burnt ground');

  // ---- destruction --------------------------------------------------------------------------------------
  const dst = await h.evalG((G) => {
    const D = G.destruction;
    const C = G.combat;
    const rw = window.__rw;
    const L = window.__fr;
    G.fire.clear(true);
    if (window.__car) G.vehicles.despawn(window.__car);
    const res = { kinds: D.kinds.length, materials: Object.keys(D.materials) };
    // registered glass pane, shot through
    let broke = 0;
    const gp = rw.at(8, -6);
    const pane = { pos: { x: gp.x, y: gp.y + 1.4, z: gp.z }, w: 2.4, h: 2, nx: -rw.fx, nz: -rw.fz, key: 'smoke:pane', alarm: true, onBreak: () => broke++ };
    const hd = D.registerGlass(pane);
    const o = { x: gp.x - rw.fx * 6, y: gp.y + 1.4, z: gp.z - rw.fz * 6 };
    const b0 = L.breaks.length;
    const miss = D.rayGlass({ x: o.x, y: o.y + 8, z: o.z }, { x: rw.fx, y: 0, z: rw.fz }, 20, null);
    C.fire(G.player, 'pistol', o, { x: rw.fx, y: 0, z: rw.fz }, { spread: 0 });
    res.glass = { handle: !!hd, miss, broke, flag: hd.broken, ev: L.breaks.slice(b0), key: D.isBroken('smoke:pane'), again: D.registerGlass(pane).broken, alarm: D.stats().alarms };
    // a building's shop window (buildings.js breaks its own panes and announces them)
    const sw = rw.at(12, 8);
    const d0 = D.stats();
    G.events.emit('prop:break', { prop: { x: sw.x, y: sw.y + 1.5, z: sw.z, w: 3, h: 2, nx: rw.fz, nz: -rw.fx, broken: true }, kind: 'glass', pos: { x: sw.x, y: sw.y + 1.5, z: sw.z }, info: { type: 'bullet', instigator: G.player } });
    const d1 = D.stats();
    res.shop = { broken: d1.broken - d0.broken, shards: d1.instances - d0.instances, alarms: d1.alarms };
    // a prop crate
    const cp = rw.at(10, 5);
    const crate = G.props && G.props.spawn ? G.props.spawn('crate', { x: cp.x, y: NaN, z: cp.z }, 0, { dynamic: true }) : null;
    const b1 = L.breaks.length;
    if (crate) C.dealDamage(crate, 200, { type: 'melee', instigator: G.player, source: G.player, point: crate.pos, dir: { x: rw.fx, y: 0, z: rw.fz }, impulse: 300 });
    res.crate = { spawned: !!crate, broken: crate ? crate.broken : null, ev: L.breaks.slice(b1), bodies: D.stats().bodies };
    // pre-fractured fence: weakens piece by piece, then collapses
    const fp = rw.at(16, -4);
    const fence = D.spawn('wood_fence', { x: fp.x, y: NaN, z: fp.z }, 0.3);
    const pieces0 = D.stats().instances;
    C.dealDamage(fence, 20, { type: 'melee', instigator: G.player, point: fence.pos, dir: { x: rw.fx, y: 0, z: rw.fz }, impulse: 200 });
    const part = { hp: fence.health, loose: fence.looseGone, broken: fence.broken, registered: G.entities.byType('prop').has(fence), collider: fence.colliders.length };
    const b2 = L.breaks.length;
    const did = D.break(fence, { type: 'explosion', point: fence.pos, instigator: G.player });
    res.fence = { part, did, alive: fence.alive, broken: fence.broken, ev: L.breaks.slice(b2), twice: D.break(fence, null), colliders: fence.colliders.length, pieces0 };
    // glass panel structure: the pane goes where it is shot, the frame stays
    const pp = rw.at(20, 6);
    const panel = D.spawn('glass_panel', { x: pp.x, y: NaN, z: pp.z }, Math.atan2(rw.fx, rw.fz));
    C.fire(G.player, 'pistol', { x: pp.x - rw.fx * 5, y: pp.y + 1.3, z: pp.z - rw.fz * 5 }, { x: rw.fx, y: 0, z: rw.fz }, { spread: 0 });
    res.panel = { paneGone: panel.items.filter((i) => i.spec.glass && i.gone).length, frame: panel.alive && !panel.broken };
    // registered explosive breakable chains through G.combat.explode
    const bp = rw.at(40, 0);
    const mk = (dx) => ({ type: 'prop', pos: new G.player.pos.constructor(bp.x + dx, bp.y + 0.5, bp.z), radius: 0.6, alive: true });
    const e1 = mk(0);
    const e2 = mk(2.5);
    for (const e of [e1, e2]) {
      G.entities.add(e);
      D.registerBreakable(e, { material: 'metal', hp: 30, explosive: { radius: 5, damage: 120 } });
    }
    const ex0 = L.explosions;
    C.dealDamage(e1, 100, { type: 'bullet', instigator: G.player, point: e1.pos });
    G.debug.advance(1, { render: false });
    res.chain = { e1: e1.broken, e2: e2.broken, booms: L.explosions - ex0, health: typeof e1.takeDamage };
    // debris budget
    const dp = rw.at(12, 0);
    let made = 0;
    for (let i = 0; i < 10; i++) made += D.spawnDebris({ x: dp.x, y: dp.y + 1, z: dp.z }, ['wood', 'metal', 'concrete', 'glass', 'plastic', 'cardboard'][i % 6], 14, 600);
    res.debris = { made, st: D.stats() };
    res.vandal = L.vandal;
    res.alarmStim = L.alarm;
    return res;
  });
  h.log('destruction: ' + JSON.stringify(dst).slice(0, 900));
  h.assert(dst.kinds >= 10 && dst.materials.length === 6, 'structure kinds + 6 materials');
  h.assert(dst.glass.miss === 0 && dst.glass.broke === 1 && dst.glass.flag, 'a bullet breaks the registered pane it passes through (not one it misses)');
  h.assert(dst.glass.ev.length === 1 && dst.glass.ev[0].kind === 'glass' && dst.glass.ev[0].hasPos, 'prop:break {kind: glass} for the pane');
  h.assert(dst.glass.key && dst.glass.again, 'broken panes stay broken for the session (key)');
  h.assert(dst.shop.broken === 1 && dst.shop.shards > 0 && dst.shop.alarms >= 1, 'a broken shop window of a building gets shards and an alarm (' + JSON.stringify(dst.shop) + ')');
  h.assert(dst.glass.alarm === 1, 'shop glass rings an alarm');
  h.assert(dst.crate.spawned && dst.crate.broken, 'a prop crate breaks');
  h.assert(dst.crate.ev.length === 1 && dst.crate.ev[0].kind === 'crate' && dst.crate.ev[0].material === 'wood', "prop:break carries the prop kind ('crate') and the material: " + JSON.stringify(dst.crate.ev));
  h.assert(dst.crate.bodies >= 3, 'the crate fractured into debris bodies (' + dst.crate.bodies + ')');
  h.assert(dst.fence.part.registered && dst.fence.part.collider >= 1 && dst.fence.part.loose >= 1 && !dst.fence.part.broken, 'a damaged fence loses planks but stands (' + JSON.stringify(dst.fence.part) + ')');
  h.assert(dst.fence.did && !dst.fence.alive && dst.fence.broken && dst.fence.colliders === 0 && !dst.fence.twice, 'break() collapses it once');
  h.assert(dst.fence.ev.length === 1 && dst.fence.ev[0].kind === 'wood', 'prop:break {kind: wood} for the fence');
  h.assert(dst.panel.paneGone === 1 && dst.panel.frame, 'shooting a glass panel shatters the pane, the frame stays');
  h.assert(dst.chain.e1 && dst.chain.e2 && dst.chain.booms >= 2 && dst.chain.health === 'function', 'registered explosive breakables chain (' + dst.chain.booms + ' explosions)');
  h.assert(dst.debris.st.bodies <= dst.debris.st.bodyCap, 'debris bodies capped (' + dst.debris.st.bodies + ' ≤ ' + dst.debris.st.bodyCap + ', asked ' + 140 + ')');
  h.assert(dst.debris.st.resting <= dst.debris.st.restCap && dst.debris.st.instances <= dst.debris.st.capacity, 'rubble + instances capped');
  h.assert(dst.vandal >= 3 && dst.alarmStim >= 1, "'vandalism' / 'alarm' stimuli emitted");
  await h.advance(16, { render: false });
  const settled = await h.evalG((G) => ({ st: G.destruction.stats(), phys: G.physics.stats() }));
  h.assert(settled.st.bodies <= 2, 'debris bodies are released once at rest (' + settled.st.bodies + ')');

  // ---- cleanup after a teleport -----------------------------------------------------------------------
  const clean = await h.evalG((G, s) => {
    const rw = window.__rw;
    const D = G.destruction;
    G.fire.ignite(rw.at(10), { size: 2.4, duration: 60 });
    D.spawnDebris(rw.at(9), 'wood', 10, 400);
    const v = G.vehicles.spawn('kei_truck', { pos: rw.at(20, -4), yaw: 0 });
    G.fire.ignite(v, { instigator: G.player });
    G.debug.advance(0.5, { render: false });
    const before = { cells: G.fire.cellCount, fires: G.fire.list.length, bodies: D.stats().bodies, onFire: v.onFire };
    G.debug.teleport(s.x, s.z);
    G.player.teleport(s.x, NaN, s.z);
    G.debug.advance(1, { render: false });
    G.vehicles.despawn(v);
    G.debug.advance(1, { render: false });
    const fs = G.fire.stats();
    const res = { before, cells: fs.cells, hearths: fs.hearths, fires: G.fire.list.length, flames: fs.flames, proxies: fs.proxies, entities: G.entities.byType('fire').size, bodies: D.stats().bodies };
    G.fire.clear(true);
    D.clear();
    res.structs = D.stats().structures;
    res.instances = D.stats().instances;
    if (G.player.setInvincible) G.player.setInvincible(false);
    G.weather.set('clear', { instant: true });
    return res;
  }, stage);
  h.log('cleanup: ' + JSON.stringify(clean));
  h.assert(clean.before.cells >= 5 && clean.before.fires >= 2 && clean.before.onFire, 'fires burning before the teleport');
  h.assert(clean.cells === 0 && clean.hearths === 0 && clean.fires === 0 && clean.entities === 0, 'far fires are dropped after a teleport');
  h.assert(clean.flames === 0 && clean.proxies === 0, 'no flame instances / fx anchors left');
  h.assert(clean.bodies === 0, 'debris bodies far from the player are removed');
  h.assert(clean.structs === 0, 'destruction.clear() removes structures');
  const errs = await h.errors();
  h.assert(errs.length === 0, 'no errors: ' + JSON.stringify(errs).slice(0, 300));
  h.log('fire scenario done in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
};
