// Fire + destruction scenario (combat module, stage 2 — docs/api/combat.md):
// ignite → spreads on grass → rain puts it out; pools on asphalt burn but never spread; the
// extinguish API (instant and accumulated); entity ignition; a lit fuel trail runs to a leaking
// car and blows it up; registered glass / props / pre-fractured structures break with events and
// a bounded debris pool; everything is cleaned up after a teleport.
// Final integration (fire-combat): burnt ground persists in a per-chunk grid (no 64-patch cap) with
// at most one scorch decal per block; crown fire on burning trees; fire crews follow the front;
// charred rubble keeps capped merged colliders; flamethrower ground fire; grenade trail + light.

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
    // a steady 6 m/s breeze for the spread check (the clear-weather 3 m/s only tilts the odds a
    // little — see the downwind assertion below); restored after the measurement
    window.__fr.wind0 = G.weather.windBase;
    G.weather.windBase = 6;
    G.weather.windSpeed = 6;
    window.__fr.wind = { x: 0, z: 0, n: 0, sp: 0, down: 0, up: 0 };
    // count the scorch decals per 8 m vegetation block while this fire burns
    const spy = (window.__fr.scorch = { n: 0, blocks: {}, orig: G.decals.add, burnt0: G.vegetation.burnGrid.count });
    G.decals.add = function (type, pos) {
      if (type === 'scorch' && pos) {
        spy.n++;
        const k = Math.floor(pos.x / 8) + ':' + Math.floor(pos.z / 8);
        spy.blocks[k] = (spy.blocks[k] || 0) + 1;
      }
      return spy.orig.apply(this, arguments);
    };
    const f = G.fire.ignite({ x: s.x, y: s.y, z: s.z }, { size: 1, instigator: G.player });
    const again = G.fire.ignite({ x: s.x + 1.5, y: s.y, z: s.z }, { size: 1 });
    return { ok: !!f && f.type === 'fire' && f.alive, same: f === again, listed: G.fire.list.indexOf(f) >= 0, at: G.fire.at({ x: s.x, y: s.y, z: s.z }, 1), far: G.fire.at({ x: s.x + 60, y: s.y, z: s.z }, 5), cells: G.fire.cellCount, start: window.__fr.start, payload: window.__fr.lastStart, registered: G.entities.byType('fire').has(f) };
  }, stage);
  h.assert(ign.ok && ign.listed && ign.registered, 'ignite(pos) returns a live registered fire entity');
  h.assert(ign.same, 'a fire lit next to a burning one joins it');
  h.assert(ign.start === 1 && ign.payload, 'fire:start emitted once with {fire, pos}');
  h.assert(ign.at && !ign.far, 'G.fire.at() answers by distance');
  // 14 s of burning, sampled every second: the wind keeps veering slowly (its direction depends on
  // the whole session's simulated time, so on which scenarios ran before), so the front is measured
  // along the time-averaged wind over every cell that burned, not along the last instant's wind
  // over the cells still alight
  const sampleWind = () =>
    h.evalG((G) => {
      const W = window.__fr.wind;
      const wd = G.weather.windDir;
      W.x += wd.x;
      W.z += wd.z !== undefined ? wd.z : wd.y;
      W.sp += G.weather.windSpeed;
      W.n++;
      W.cells = W.cells || new Map();
      for (const c of G.fire.cells) W.cells.set(Math.round(c.x * 2) + ':' + Math.round(c.z * 2), [c.x, c.z]);
    });
  for (let i = 0; i < 14; i++) {
    await h.advance(1, { render: false });
    await sampleWind();
  }
  const spread = await h.evalG((G, s) => {
    const st = G.fire.stats();
    let maxD = 0;
    for (const c of G.fire.cells) maxD = Math.max(maxD, Math.hypot(c.x - s.x, c.z - s.z));
    const hot = G.fire.cells.reduce((a, c) => (c.heat > a.heat ? c : a), G.fire.cells[0]);
    // how far the burning front reached down / up the (mean) wind from where it was lit
    const W = window.__fr.wind;
    const wl = Math.hypot(W.x, W.z) || 1;
    const wx = W.x / wl;
    const wz = W.z / wl;
    let down = 0;
    let up = 0;
    let nd = 0;
    let nu = 0;
    for (const [x, z] of W.cells.values()) {
      const a = (x - s.x) * wx + (z - s.z) * wz;
      if (a > down) down = a;
      if (-a > up) up = -a;
      if (a > 1) nd++;
      else if (a < -1) nu++;
    }
    const out = { st, maxD, down, up, nd, nu, burnt: W.cells.size, wind: W.sp / Math.max(1, W.n), heat: hot ? G.fire.heatAt({ x: hot.x, y: hot.y + 0.5, z: hot.z }) : 0, stim: window.__fr.stim, burntOrigin: G.fire.fuelAt(s.x, s.z) };
    G.weather.windBase = window.__fr.wind0;
    return out;
  }, stage);
  h.log('grass fire after 14 s: ' + JSON.stringify(spread.st) + ' downwind ' + spread.down.toFixed(1) + ' m / upwind ' + spread.up.toFixed(1) + ' m, cells ' + spread.nd + ' / ' + spread.nu + ' of ' + spread.burnt + ' at ' + spread.wind.toFixed(1) + ' m/s');
  h.assert(spread.st.cells >= 8, 'the grass fire spread (' + spread.st.cells + ' cells)');
  h.assert(spread.st.cells <= stage.cap, 'active cells stay under the quality cap (' + spread.st.cells + ' ≤ ' + stage.cap + ')');
  h.assert(spread.st.hearths === 1, 'one fire entity owns the whole burning area');
  h.assert(spread.maxD > 5 && spread.maxD < 60, 'the front moved a believable distance (' + spread.maxD.toFixed(1) + ' m in 14 s)');
  h.assert(spread.heat > 0.3, 'heatAt() inside the flames (' + spread.heat + ')');
  h.assert(spread.stim >= 3, "periodic 'fire' stimuli (" + spread.stim + ')');
  h.assert(spread.st.flames > 0 && spread.st.flames <= spread.st.flameCap, 'flame instances within their buffer');
  h.assert(spread.st.simMs < 2, 'fire simulation cost ' + spread.st.simMs.toFixed(3) + ' ms / tick');
  // measured over 32 meadows / seeds / wind phases (14 s burns): at the clear-weather 3 m/s the
  // furthest-cell comparison lost 2 / 32 (8.2 vs 10.0 m, 4.8 vs 5.5 m: the wind's slight bias drowns
  // in the random spread timers); at 6 m/s it held 32 / 32 with ≥ 3 m to spare (downwind 6.5–26.6 m,
  // upwind 0–12.9 m) and downwind cells outnumbered upwind ones 32 / 32 (worst 35 vs 27)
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

  // ---- burnt ground: one scorch decal per block at most, burnt cells persist beyond 64 ---------------------
  const burnt = await h.evalG((G, s) => {
    const V = G.vegetation;
    // the 8 m blocks char a few seconds after the fire has left them
    G.debug.advance(8, { render: false });
    const spy = window.__fr.scorch;
    G.decals.add = spy.orig;
    let most = 0;
    for (const k in spy.blocks) most = Math.max(most, spy.blocks[k]);
    const res = { decals: spy.n, blocks: Object.keys(spy.blocks).length, most, cells: V.burnGrid.count - spy.burnt0, origin: V.burntAt(s.x, s.z), originFuel: G.fire.fuelAt(s.x, s.z), queue: G.fire.stats().vegQueue };
    // the public API still leaves exactly one decal per call unless told not to
    let n = 0;
    const add = G.decals.add;
    G.decals.add = function (type) {
      if (type === 'scorch') n++;
      return add.apply(this, arguments);
    };
    V.burnAt({ x: s.x + 300, y: 0, z: s.z + 300 }, 3);
    res.api1 = n;
    V.burnAt({ x: s.x + 300, y: 0, z: s.z + 330 }, 3, { decal: false });
    res.api0 = n - res.api1;
    G.decals.add = add;
    // 96 separate patches (the old list forgot everything before the last 64)
    const pts = [];
    const c0 = V.burnGrid.count;
    for (let i = 0; i < 96; i++) {
      const q = { x: s.x + 400 + (i % 12) * 14, y: 0, z: s.z + 400 + Math.floor(i / 12) * 14 };
      pts.push(q);
      V.burnAt(q, 2, { decal: false, trees: false });
    }
    window.__fr.patches = pts;
    res.marked = V.burnGrid.count - c0;
    res.kept = pts.filter((q) => V.burntAt(q.x, q.z)).length;
    res.first = V.burntAt(pts[0].x, pts[0].z);
    res.between = V.burntAt(pts[0].x + 7, pts[0].z + 7);
    return res;
  }, stage);
  h.log('burnt ground: ' + JSON.stringify(burnt));
  h.assert(burnt.cells > 8 && burnt.origin, 'the wildfire left burnt cells in the vegetation grid (' + burnt.cells + ')');
  h.assert(burnt.most <= 1, 'at most one scorch decal per 8 m block (' + burnt.decals + ' decals over ' + burnt.blocks + ' blocks, most ' + burnt.most + ')');
  h.assert(burnt.api1 === 1 && burnt.api0 === 0, 'burnAt() leaves one decal, {decal: false} none');
  h.assert(burnt.kept === 96 && burnt.first && burnt.marked >= 96 && !burnt.between, 'burnt patches beyond 64 persist (' + burnt.kept + ' / 96 kept)');
  h.assert(burnt.originFuel < 0.2, 'burnt ground has (almost) no fuel left (' + burnt.originFuel + ')');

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

  // ---- crown fire: a burning tree carries flames in its crown, then stands as a snag ------------------------
  const forest = await h.evalG((G, s) => {
    G.fire.clear(true);
    const W = G.world;
    const V = G.vegetation;
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let spot = null;
    const seen = {};
    for (let i = 0; i < 6000 && !spot; i++) {
      const x = (rnd() - 0.5) * 9000;
      const z = (rnd() - 0.5) * 7000;
      seen[W.biomeAt(x, z) + '/' + W.surfaceAt(x, z)] = 1;
      if (W.biomeAt(x, z) === 'forest' && !W.isWater(x, z) && V.densityAt(x, z) > 0.5 && G.fire.fuelAt(x, z) > 0.3 && !V.burntAt(x, z)) spot = { x, z };
    }
    if (!spot) return { none: Object.keys(seen).join(' ') };
    G.debug.teleport(spot.x, spot.z);
    G.player.teleport(spot.x, NaN, spot.z);
    window.__fr.forest = spot;
    return spot;
  }, stage);
  h.assert(forest && !forest.none, 'found a forest for the crown fire (' + JSON.stringify(forest) + ')');
  await h.settle(15000);
  const crown = await h.evalG((G) => {
    const V = G.vegetation;
    const sp = window.__fr.forest;
    G.weather.set('clear', { instant: true });
    G.weather.wetness = 0;
    const all = V.treesNear({ x: sp.x, y: 0, z: sp.z }, 50, []).map((t) => ({ x: t.x, y: t.y, z: t.z, key: t.key, height: t.height, species: t.species, burnt: t.burnt, broken: t.broken }));
    const tall = all.filter((t) => !t.burnt && !t.broken && t.height >= 9 && t.species !== 'cactus').sort((a, b) => Math.hypot(a.x - sp.x, a.z - sp.z) - Math.hypot(b.x - sp.x, b.z - sp.z));
    if (!tall.length) return { none: true, trees: all.length, maxH: all.reduce((m, t) => Math.max(m, t.height), 0) };
    const t = tall[0];
    const state = () => {
      const q = V.treesNear({ x: t.x, y: t.y, z: t.z }, 1.5, []).find((e) => e.key === t.key);
      return q ? { burnt: !!q.burnt, broken: !!q.broken } : null;
    };
    G.debug.seedRandom(7803);
    const f = G.fire.ignite({ x: t.x + 0.6, y: t.y, z: t.z + 0.6 }, { size: 1.4, instigator: G.player });
    const res = { lit: !!f, height: t.height, species: t.species, top: 0, crowns: 0, crownFlames: 0, proxyTop: 0, greenWhile: null, tCrown: -1, tSnag: -1, cells: 0 };
    let own = false;
    for (let i = 0; i < 240 && res.tSnag < 0; i++) {
      G.debug.advance(0.5, { render: false });
      const st = G.fire.stats();
      res.cells = Math.max(res.cells, st.cells);
      res.crowns = Math.max(res.crowns, st.crowns);
      res.crownFlames = Math.max(res.crownFlames, st.crownFlames);
      res.top = Math.max(res.top, st.crownTop);
      res.proxyTop = Math.max(res.proxyTop, st.proxyTop);
      const burning = G.fire.cells.some((c) => c.tkey === t.key);
      if (burning && !own) {
        own = true;
        res.tCrown = (i + 1) * 0.5;
        const q = state();
        res.greenWhile = q ? !q.burnt : null;
      }
      if (own && !burning) {
        const q = state();
        if (q && (q.burnt || q.broken)) res.tSnag = (i + 1) * 0.5;
      }
    }
    res.simMs = G.fire.stats().simMs;
    res.flames = G.fire.stats().flames;
    res.flameCap = G.fire.stats().flameCap;
    res.snags = V.treesNear({ x: t.x, y: t.y, z: t.z }, 14, []).filter((e) => e.burnt).length;
    G.fire.clear(true);
    return res;
  });
  h.log('crown fire: ' + JSON.stringify(crown));
  h.assert(!crown.none, 'a tall tree stands in the forest (' + JSON.stringify(crown) + ')');
  h.assert(crown.lit && crown.tCrown >= 0 && crown.crowns >= 1, 'the fire climbed into a tree crown (' + crown.crowns + ' crowns)');
  h.assert(crown.top > 6, 'flame emitters above 6 m on a burning tree (top ' + crown.top.toFixed(1) + ' m, tree ' + crown.height.toFixed(1) + ' m)');
  h.assert(crown.crownFlames >= 2 && crown.flames <= crown.flameCap, 'crown flames are drawn within the flame buffer (' + crown.crownFlames + ')');
  h.assert(crown.proxyTop > 3, 'the fire light / smoke anchor sits up in the crown (' + crown.proxyTop.toFixed(1) + ' m)');
  h.assert(crown.greenWhile === true, 'the tree keeps its crown while it burns');
  h.assert(crown.tSnag > 0 && crown.snags >= 1, 'the burnt-out tree is left as a charred snag (' + crown.tSnag + ' s)');

  // ---- fire crew: follows the front when it has moved on ---------------------------------------------------
  const crewStage = await h.evalG((G) => {
    G.fire.clear(true);
    const R = G.roads;
    const P = G.player;
    let seed = 23;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let pick = null;
    for (let i = 0; i < 60 && !pick; i++) {
      const q = R.randomLaneNear(P.pos.x, P.pos.z, 60, 900 + i * 40, rnd);
      if (!q || !q.lane || q.lane.length < 240 || q.lane.traffic === false || q.lane.segment.bridge || q.lane.segment.tunnel) continue;
      const a = R.lanePoint(q.lane, 110, {});
      const okGround = (pt) => Math.abs(pt.y - G.world.heightAt(pt.x, pt.z)) < 0.6 && !G.world.isWater(pt.x, pt.z) && G.fire.fuelAt(pt.x, pt.z) === 0;
      if (!okGround(a) || !okGround(R.lanePoint(q.lane, 10, {})) || !okGround(R.lanePoint(q.lane, 170, {})) || !okGround(R.lanePoint(q.lane, 225, {}))) continue;
      pick = { lane: q.lane, a: { x: a.x, y: a.y, z: a.z }, len: q.lane.length };
    }
    if (!pick) return null;
    window.__fr.crew = pick;
    const side = { x: pick.a.x + 30, z: pick.a.z + 30 };
    G.debug.teleport(side.x, side.z);
    P.teleport(side.x, NaN, side.z);
    return { a: pick.a, len: pick.len };
  });
  h.assert(crewStage, 'found a road for the fire crew');
  await h.settle(15000);
  const crew = await h.evalG((G) => {
    const R = G.roads;
    const K = window.__fr.crew;
    const A = K.a;
    G.weather.set('clear', { instant: true });
    G.weather.wetness = 0;
    G.debug.seedRandom(7804);
    G.fire.ignite(A, { size: 1.6, fuel: 400, instigator: G.player });
    const from = R.lanePoint(K.lane, 10, {});
    const job = G.traffic.dispatch('fire', A, { force: true, from: { x: from.x, z: from.z } });
    const res = { job: !!job, phases: [] };
    if (!job) return res;
    const v = job.vehicle;
    const note = () => {
      if (res.phases[res.phases.length - 1] !== job.phase) res.phases.push(job.phase);
    };
    let t = 0;
    for (; t < 90 && job.phase === 'enroute'; t += 0.5) {
      G.debug.advance(0.5, { render: false });
      note();
    }
    res.arrive = { t, phase: job.phase, d: +Math.hypot(v.pos.x - A.x, v.pos.z - A.z).toFixed(1) };
    if (job.phase !== 'onscene') return res;
    // the front moves on: the first seat is out, the fire now burns further down the road, out of
    // the monitor's reach
    G.fire.extinguish(A, 10, 1);
    const far = (q) => Math.hypot(q.x - v.pos.x, q.z - v.pos.z);
    let B = null;
    for (let sB = 150; sB <= 225 && !B; sB += 5) {
      const q = R.lanePoint(K.lane, sB, {});
      if (far(q) >= 52 && Math.hypot(q.x - A.x, q.z - A.z) >= 40) B = { x: q.x, y: q.y, z: q.z };
    }
    if (!B) return res;
    res.moved = +Math.hypot(B.x - A.x, B.z - A.z).toFixed(1);
    res.d0 = +far(B).toFixed(1);
    G.fire.ignite(B, { size: 1.6, fuel: 400, instigator: G.player });
    res.cells0 = G.fire.cellCount;
    res.aimT = -1;
    res.outT = -1;
    res.dMin = res.d0;
    for (t = 0; t < 110 && res.outT < 0; t += 0.5) {
      G.debug.advance(0.5, { render: false });
      note();
      if (res.aimT < 0 && job.aim && Math.hypot(job.aim.x - B.x, job.aim.z - B.z) < 5) res.aimT = t + 0.5;
      if (v.alive !== false) res.dMin = Math.min(res.dMin, far(B));
      if (G.fire.cellCount === 0) res.outT = t + 0.5;
    }
    res.moves = job.moves;
    res.dEnd = +far(B).toFixed(1);
    res.dMin = +res.dMin.toFixed(1);
    res.truckFire = !!v.onFire;
    res.phase = job.phase;
    G.traffic.clear();
    G.fire.clear(true);
    return res;
  });
  h.log('fire crew: ' + JSON.stringify(crew));
  h.assert(crew.job && crew.arrive && crew.arrive.phase === 'onscene', 'a dispatched fire truck reaches the fire (' + JSON.stringify(crew.arrive) + ')');
  h.assert(crew.moved >= 38 && crew.d0 >= 50, 'the front moved ' + crew.moved + ' m, ' + crew.d0 + ' m from the truck');
  h.assert(crew.aimT > 0 && crew.aimT <= 4, 'the crew re-targets the new front within a few seconds (' + crew.aimT + ' s)');
  // ('regroup' lasts one tick when the crew is still aboard: the second 'enroute' is the proof)
  h.assert(crew.moves >= 1 && crew.phases.lastIndexOf('enroute') > crew.phases.indexOf('onscene') && crew.dMin < crew.d0 - 15, 'the truck drives on to the new front (' + crew.d0 + ' → ' + crew.dMin + ' m, ' + crew.moves + ' move)');
  h.assert(crew.outT > 0 && !crew.truckFire, 'and puts it out (' + crew.outT + ' s)');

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

  // ---- charred rubble keeps a few merged colliders, capped; ember glow data --------------------------------
  const rubble = await h.evalG((G) => {
    const D = G.destruction;
    const rw = window.__rw;
    const made = [];
    for (let i = 0; i < 9; i++) {
      const q = rw.at(30 + (i % 3) * 7, -14 - Math.floor(i / 3) * 7);
      const st = D.spawn(i % 2 ? 'pallet_stack' : 'crate_stack', { x: q.x, y: NaN, z: q.z }, i * 0.7);
      if (!st) continue;
      made.push(st);
      if (st.ignite) st.ignite({ instigator: G.player });
      else st.charred = true;
    }
    G.debug.advance(0.6, { render: false });
    const lit = made.filter((st) => st.charred).length;
    for (const st of made) D.break(st, { type: 'explosion', point: st.pos, instigator: G.player });
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      G.debug.advance(0.5, { render: false });
      peak = Math.max(peak, D.stats().rubbleColliders);
    }
    const st = D.stats();
    const c0 = st.rubbleColliders;
    // a body rests on the rubble: a ray from above meets the heap, not the tarmac
    let lo = 1e9;
    let hi = -1e9;
    for (let d = 24; d <= 52; d += 0.4) for (let sd = -34; sd <= -8; sd += 0.4) {
      const q = rw.at(d, sd);
      const hit = G.physics.raycast({ x: q.x, y: rw.y + 3, z: q.z }, { x: 0, y: -1, z: 0 }, 8);
      if (!hit) continue;
      lo = Math.min(lo, hit.point.y);
      hi = Math.max(hi, hit.point.y);
    }
    const top = hi > lo ? +(hi - lo).toFixed(2) : null;
    G.fire.clear(true);
    D.clearDebris ? D.clearDebris() : D.clear();
    G.debug.advance(0.3, { render: false });
    return { made: made.length, lit, peak, colliders: c0, cap: st.rubbleCap, charred: st.charred, resting: st.resting, top, after: D.stats().rubbleColliders };
  });
  h.log('charred rubble: ' + JSON.stringify(rubble));
  h.assert(rubble.made >= 6 && rubble.lit >= 6 && rubble.charred >= 10, 'burnt structures leave charred rubble (' + rubble.charred + ' pieces)');
  h.assert(rubble.colliders >= 1 && rubble.top >= 0.08 && rubble.top <= 0.6, 'rubble at rest keeps static colliders (' + rubble.colliders + ', top ' + rubble.top + ' m)');
  h.assert(rubble.peak <= rubble.cap && rubble.colliders <= rubble.cap, 'rubble colliders capped (' + rubble.peak + ' ≤ ' + rubble.cap + ')');
  h.assert(rubble.after === 0, 'the colliders go with the rubble');

  // ---- flamethrower ground fire + grenade readability ----------------------------------------------------
  const flame = await h.evalG((G) => {
    const rw = window.__rw;
    const C = G.combat;
    const W = G.weapons;
    const P = G.player;
    G.fire.clear(true);
    P.teleport(rw.X0, NaN, rw.Z0, Math.atan2(rw.fx, rw.fz));
    G.debug.advance(0.3, { render: false });
    const g0 = W.jets.ground;
    const eye = { x: P.pos.x, y: P.pos.y + 1.45, z: P.pos.z };
    // sweep the jet across the tarmac for 3 s
    const T = 3;
    for (let t = 0; t < T; t += 1 / 30) {
      const a = (t / T - 0.5) * 1.5;
      const fx = rw.fx * Math.cos(a) - rw.fz * Math.sin(a);
      const fz = rw.fz * Math.cos(a) + rw.fx * Math.sin(a);
      const d = { x: fx, y: -0.22, z: fz };
      const l = Math.hypot(d.x, d.y, d.z);
      C.fire(P, 'flamethrower', eye, { x: d.x / l, y: d.y / l, z: d.z / l });
      G.debug.advance(1 / 30, { render: false });
    }
    const g1 = W.jets.ground;
    const res = { perSec: (g1.ignitions - g0.ignitions) / T, burning: g1.burning, cap: g1.cap, spacing: g1.spacing, size: g1.size, fuel: g1.fuel, cells: G.fire.cellCount, kinds: G.fire.cells.every((c) => c.kind === 0) };
    // holding the jet on one spot refreshes that pool instead of stacking new ones
    const d = { x: rw.fx, y: -0.22, z: rw.fz };
    const l = Math.hypot(d.x, d.y, d.z);
    for (let t = 0; t < 1.5; t += 1 / 30) {
      C.fire(P, 'flamethrower', eye, { x: d.x / l, y: d.y / l, z: d.z / l });
      G.debug.advance(1 / 30, { render: false });
    }
    const g2 = W.jets.ground;
    res.still = g2.ignitions - g1.ignitions;
    G.debug.advance(1, { render: false });
    res.cellsLater = G.fire.cellCount;
    G.debug.advance(g2.fuel + 4, { render: false });
    res.cellsEnd = G.fire.cellCount;
    res.burningEnd = W.jets.ground.burning;
    // grenade: smoke trail + blinking light while it flies
    const o = { x: P.pos.x, y: P.pos.y + 1.5, z: P.pos.z };
    const n0 = W.projectiles.count;
    C.fire(P, 'grenade', o, { x: rw.fx * 0.8, y: 0.6, z: rw.fz * 0.8 });
    G.debug.advance(0.4, { render: false });
    const p = W.projectiles.list[W.projectiles.list.length - 1];
    res.grenade = p && W.projectiles.count > n0 ? { trail: !!p.trail, light: !!p.light, lightOn: !!(p.light && p.light.parent), big: p.mesh && p.mesh.scale ? +p.mesh.scale.x.toFixed(2) : null, r: p.radius || null } : null;
    let blinks = 0;
    let last = null;
    for (let i = 0; i < 90 && p && p.alive; i++) {
      G.debug.advance(1 / 30, { render: false });
      if (p.light && last !== null && p.light.visible !== last) blinks++;
      if (p.light) last = p.light.visible;
    }
    res.blinks = blinks;
    G.debug.advance(3, { render: false });
    res.left = W.projectiles.count;
    G.fire.clear(true);
    return res;
  });
  h.log('flamethrower / grenade: ' + JSON.stringify(flame));
  // the 3 s sweep covers ~10 m of tarmac at 1 m spacing: 9-10 ignitions depending on the jet's spread
  h.assert(flame.perSec >= 2.5, 'a sweeping flamethrower lights the ground ' + flame.perSec.toFixed(1) + ' times / s');
  h.assert(flame.spacing >= 1 && flame.size >= 1.2 && flame.fuel >= 8, 'ground fires spaced ≥ 1 m, size ~1.3, fuel ~10 s');
  h.assert(flame.burning <= flame.cap && flame.burning >= 7 && flame.cells >= 5 && flame.kinds, 'pools burn on the tarmac within the cap (' + flame.burning + ' ≤ ' + flame.cap + ', ' + flame.cells + ' cells)');
  h.assert(flame.still <= 1, 'a held jet refreshes its pool instead of stacking fires (' + flame.still + ')');
  h.assert(flame.cellsLater > 0 && flame.cellsEnd === 0 && flame.burningEnd <= flame.cap, 'the pools burn on, then out with their fuel');
  h.assert(flame.grenade && flame.grenade.trail && flame.grenade.light, 'a flying grenade has a smoke trail and a light (' + JSON.stringify(flame.grenade) + ')');
  h.assert(flame.blinks >= 2 && flame.left === 0, 'the grenade light blinks (' + flame.blinks + ') until it goes off');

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
    res.patches = window.__fr.patches.filter((q) => G.vegetation.burntAt(q.x, q.z)).length;
    res.burntOrigin = G.vegetation.burntAt(s.x, s.z);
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
  h.assert(clean.patches === 96 && clean.burntOrigin, 'burnt ground is still burnt after travelling away and back (' + clean.patches + ' / 96)');
  const errs = await h.errors();
  h.assert(errs.length === 0, 'no errors: ' + JSON.stringify(errs).slice(0, 300));
  h.log('fire scenario done in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
};
