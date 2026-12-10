// Landmarks stage 2 (great landmarks / set pieces; src/world/lm_great*.js, lm_gkit.js, lm_live.js):
// every stage-2 landmark type (POI-backed and virtual sites) generates at LOD0 near the player
// without errors, with spots and within the build-slice budget; a car drives up a stunt ramp and
// leaves the lip airborne; the ferris wheel ride starts, turns and ends; the shrine blessing,
// binoculars, tower climb and onsen soak work through the interaction contract; restricted zones
// have the documented shape; far shells (LOD1) exist for the skyline pieces; memory plateaus.
//
// Positions come from G.landmarks queries, never hard-coded.

export const timeout = 900;

const TYPES = [
  'lighthouse', 'observatory', 'radio_tower', 'viewpoint', 'stunt_jump', 'race_start', 'pier', 'marina', 'boat_dock',
  'wind_turbine', 'radio_telescope', 'crater', 'shipwreck', 'ruins', 'isle_pier', 'airfield', 'container_port',
  'ferris_wheel', 'stadium', 'train_station', 'shrine', 'temple', 'onsen', 'farm', 'lumber_mill', 'dam',
  'airport_terminal', 'hangar', 'military_base', 'prison',
];

export default async (page, h) => {
  try {
    await run(page, h);
  } finally {
    await h.evalG((G) => {
      const s = window.__lm2 || {};
      G.input.simulate(null);
      G.debug.camRelease();
      if (G.landmarks.riding) G.landmarks.stopRide();
      if (G.landmarks.scenic) G.landmarks.stopScenic();
      const p = G.player;
      if (p.state === 'vehicle') p.exitVehicle({ instant: true });
      if (p.state !== 'foot') p.respawn();
      p.setInvincible(false);
      G.landmarks.spawnVehicles = !!s.spawnVehicles;
      if (G.vehicles && G.vehicles.clear) G.vehicles.clear();
      if (G.traffic && G.traffic.setDensity && s.density !== undefined) G.traffic.setDensity(s.density);
      if (s.ambient !== undefined) G.npcs.ambient = s.ambient;
      delete window.__lm2;
    });
  }
};

async function run(page, h) {
  // ---- setup + API ---------------------------------------------------------------------------------
  const setup = await h.evalG((G, types) => {
    G.debug.setTime(12);
    G.debug.setWeather('clear');
    window.__lm2 = { spawnVehicles: G.landmarks.spawnVehicles, ambient: G.npcs.ambient, density: G.traffic && G.traffic.stats ? G.traffic.stats().density : undefined };
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    if (G.vehicles && G.vehicles.clear) G.vehicles.clear();
    if (G.npcs && G.npcs.clear) G.npcs.clear();
    G.npcs.ambient = false;
    G.landmarks.spawnVehicles = false;
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    p.setInvincible(true);
    G.debug.errors.length = 0;
    const L = G.landmarks;
    const need = ['uses', 'use', 'stopRide', 'stopScenic', 'anims', 'colliderSpecs', 'inRestricted', 'get', 'spots', 'list'];
    const counts = {};
    for (const r of L.list) counts[r.type] = (counts[r.type] || 0) + 1;
    return {
      missing: need.filter((k) => !(k in L)),
      counts,
      absent: types.filter((t) => !counts[t]),
      virtual: L.list.filter((r) => r.virtual).length,
    };
  }, TYPES);
  h.log('stage-2 records: ' + JSON.stringify(setup.counts));
  h.assert(setup.missing.length === 0, 'G.landmarks stage-2 API complete (missing: ' + setup.missing.join(', ') + ')');
  h.assert(setup.absent.length === 0, 'every stage-2 landmark type has a record (missing: ' + setup.absent.join(', ') + ')');
  h.assert(setup.virtual >= 10, 'virtual set-piece sites are indexed (' + setup.virtual + ')');

  // ---- restricted zones ------------------------------------------------------------------------------
  const zones = await h.evalG((G) => {
    const Z = G.landmarks.restrictedZones;
    return Z.map((z) => {
      const poly = z.polygon();
      const inside = G.landmarks.inRestricted(z.cx, z.cz);
      const out = G.landmarks.inRestricted(z.cx + z.w + z.d, z.cz + z.w + z.d);
      return { kind: z.kind, type: z.type, level: z.level, w: z.w, d: z.d, poly: poly.length, ok: Number.isFinite(poly[0].x), inside: inside ? inside.kind : null, out: out ? out.kind : null, name: z.name };
    });
  });
  h.log('zones: ' + JSON.stringify(zones));
  h.assert(zones.some((z) => z.kind === 'military') && zones.some((z) => z.kind === 'prison'), 'restrictedZones list the military base and the prison');
  h.assert(zones.every((z) => z.poly === 4 && z.ok && z.level >= 1 && z.inside === z.kind && z.out === null), 'zones have {kind, level, polygon()} and inRestricted() matches inside / outside');

  // ---- every type builds at LOD0 ----------------------------------------------------------------------
  const rows = [];
  for (const type of TYPES) {
    const row = await h.evalG(
      async (G, type) => {
        const recs = G.landmarks.list.filter((r) => r.type === type);
        const r0 = recs[0];
        const errs0 = G.debug.errors.length;
        const b = { cx: r0.cx, cz: r0.cz, w: r0.w, d: r0.d, yaw: r0.yaw };
        const fx = Math.sin(b.yaw);
        const fz = Math.cos(b.yaw);
        const off = r0.lotless ? 0 : b.d * 0.5 + 6;
        G.debug.teleport(b.cx + fx * off, b.cz + fz * off);
        let rec = G.landmarks.get(r0.poi.id);
        for (let i = 0; i < 10; i++) {
          G.debug.settle(30000);
          rec = G.landmarks.get(r0.poi.id);
          if (rec.lod === 0) break;
          G.debug.advance(0.5, { render: false });
          await new Promise((r) => setTimeout(r, 0));
        }
        G.debug.advance(1.0, { render: false });
        const st = G.landmarks.stats();
        let spots = 0;
        for (const k in rec.spots) spots += rec.spots[k].length;
        return {
          type, id: r0.poi.id, lod: rec.lod, built: rec.built, spots,
          uses: G.landmarks.uses(r0.poi.id).map((u) => u.kind),
          anims: G.landmarks.anims(r0.poi.id).map((a) => a.kind),
          cols: G.landmarks.colliderSpecs(r0.poi.id).length,
          worst: st.byType[type] ? +st.byType[type].worst.toFixed(1) : null,
          errors: G.debug.errors.slice(errs0).map((e) => e.msg + ' @' + e.system).slice(0, 3),
        };
      },
      type
    );
    rows.push(row);
  }
  // a slice over budget must reproduce: rebuild that type once from afar (a GC pause or a
  // shader compile on the main thread lands in a random slice, a heavy step lands there again)
  for (const r of rows) {
    if (!(r.worst >= 40)) continue;
    r.firstWorst = r.worst;
    r.worst = await h.evalG(async (G, a) => {
      const rec0 = G.landmarks.get(a.id).bounds; // {cx, cz, …} (the list entries carry cx / cz directly)
      let far = null;
      let fd = 0;
      for (const o of G.landmarks.list) {
        const d = Math.hypot(o.cx - rec0.cx, o.cz - rec0.cz);
        if (d > fd) {
          fd = d;
          far = o;
        }
      }
      G.debug.teleport(far.cx, far.cz);
      for (let i = 0; i < 4; i++) {
        G.debug.settle(30000);
        G.debug.advance(0.5, { render: false });
      }
      const bt = G.landmarks.stats().byType[a.type];
      if (bt) bt.worst = 0;
      G.debug.teleport(rec0.cx, rec0.cz);
      for (let i = 0; i < 10; i++) {
        G.debug.settle(30000);
        if (G.landmarks.get(a.id).lod === 0) break;
        G.debug.advance(0.5, { render: false });
        await new Promise((res) => setTimeout(res, 0));
      }
      G.debug.advance(1.0, { render: false });
      const b2 = G.landmarks.stats().byType[a.type];
      return b2 ? +b2.worst.toFixed(1) : 0;
    }, { id: r.id, type: r.type });
  }
  for (const r of rows) h.log(r.type + ': ' + JSON.stringify(r));
  const bad = rows.filter((r) => r.lod !== 0 || !r.built || r.errors.length);
  h.assert(bad.length === 0, 'every stage-2 type builds at LOD0 without errors (' + bad.map((r) => r.type + ':' + r.lod + ':' + r.errors.join('|')).join(', ') + ')');
  const noSpots = rows.filter((r) => r.spots < 1);
  h.assert(noSpots.length === 0, 'every stage-2 landmark exposes mission spots (' + noSpots.map((r) => r.type).join(', ') + ')');
  const solid = rows.filter((r) => !['shipwreck', 'ruins', 'airfield', 'crater'].includes(r.type) && r.cols < 1);
  h.assert(solid.length === 0, 'built landmarks carry colliders (' + solid.map((r) => r.type).join(', ') + ')');
  const worst = Math.max(...rows.map((r) => r.worst || 0));
  h.assert(worst < 40, 'worst stage-2 build slice under 40 ms (' + worst + ')');
  const byType = Object.fromEntries(rows.map((r) => [r.type, r]));
  h.assert(byType.ferris_wheel.anims.includes('ferris') && byType.ferris_wheel.uses.includes('ride'), 'ferris wheel turns and offers a ride');
  h.assert(byType.lighthouse.anims.includes('beam') && byType.wind_turbine.anims.includes('rotor'), 'lighthouse beam and turbine rotor are live parts');
  h.assert(byType.shrine.uses.includes('pray') && byType.temple.uses.includes('bell'), 'shrine prayer and temple bell are interaction points');
  h.assert(byType.radio_tower.uses.includes('climb') && byType.radio_tower.uses.includes('jump'), 'radio tower has climb points and a base jump');
  h.assert(byType.viewpoint.uses.includes('binoculars'), 'viewpoint has coin binoculars');

  // ---- stunt ramp: a car climbs it and leaves the lip airborne -----------------------------------------
  const ramp = await h.evalG(async (G) => {
    const recs = G.landmarks.list.filter((r) => r.type === 'stunt_jump');
    // the ramp with the longest straight road run-up (approach spot on a road)
    let pick = null;
    for (const r of recs) {
      const s = G.landmarks.spots(r.poi.id);
      if (!s || !s.approach || !s.lip) continue;
      const a = s.approach[0];
      const onRoad = G.roads && G.roads.isOnRoad ? G.roads.isOnRoad(a.x - Math.sin(a.yaw) * 30, a.z - Math.cos(a.yaw) * 30) : true;
      if (onRoad) {
        pick = { r, a, lip: s.lip[0] };
        break;
      }
      if (!pick) pick = { r, a, lip: s.lip[0] };
    }
    if (!pick) return { error: 'no ramp' };
    const { r, a, lip } = pick;
    const sx = Math.sin(a.yaw);
    const sz = Math.cos(a.yaw);
    const p = G.player;
    p.teleport(a.x - sx * 40, NaN, a.z - sz * 40, a.yaw);
    for (let i = 0; i < 8; i++) {
      G.debug.settle(30000);
      if (G.landmarks.get(r.poi.id).lod === 0) break;
      G.debug.advance(0.5, { render: false });
    }
    G.debug.advance(1.0, { render: false });
    const car = G.vehicles.spawn('sports', { pos: { x: a.x - sx * 36, z: a.z - sz * 36 }, yaw: a.yaw, engineOn: true }) || G.vehicles.spawn('sedan', { pos: { x: a.x - sx * 36, z: a.z - sz * 36 }, yaw: a.yaw, engineOn: true });
    if (!car) return { error: 'no car' };
    p.enterVehicle(car, 0, { instant: true });
    G.input.simulate({ throttle: 1 });
    const along = (x, z) => (x - lip.x) * sx + (z - lip.z) * sz; // metres past the lip
    let maxPast = -999;
    let airborne = false;
    let maxClear = -99;
    let climbY = -99;
    const y0 = car.pos.y;
    for (let i = 0; i < 60; i++) {
      if (car.body) {
        const v = car.body.linvel();
        const fwd = v.x * sx + v.z * sz;
        // hold ~26 m/s on the run-up so the test does not depend on the car's acceleration curve
        if (along(car.pos.x, car.pos.z) < -2 && fwd < 26) car.body.setLinvel({ x: sx * 26, y: v.y, z: sz * 26 }, true);
      }
      G.debug.advance(0.05);
      const past = along(car.pos.x, car.pos.z);
      maxPast = Math.max(maxPast, past);
      if (past > -1 && past < 1) climbY = Math.max(climbY, car.pos.y - lip.y);
      if (past > 2) {
        const g = G.world.groundAt ? G.world.groundAt(car.pos.x, car.pos.z) : G.world.heightAt(car.pos.x, car.pos.z);
        const clear = car.pos.y - g;
        maxClear = Math.max(maxClear, clear);
        if (clear > 1.2) airborne = true;
      }
      if (past > 30) break;
    }
    G.input.simulate(null);
    p.exitVehicle({ instant: true });
    G.vehicles.despawn(car);
    return { id: r.poi.id, maxPast: +maxPast.toFixed(1), airborne, maxClear: +maxClear.toFixed(2), climbY: +climbY.toFixed(2), rise: +(lip.y - y0).toFixed(2), errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 3) };
  });
  h.log('ramp: ' + JSON.stringify(ramp));
  h.assert(!ramp.error && ramp.climbY > -1.2, 'the car climbs the ramp to the lip (' + ramp.climbY + ' m vs lip)');
  h.assert(!ramp.error && ramp.maxPast > 8 && ramp.airborne, 'the car leaves the lip airborne (' + ramp.maxPast + ' m past, clearance ' + ramp.maxClear + ' m)');

  // ---- ferris wheel ride ---------------------------------------------------------------------------------
  const ride = await h.evalG(async (G) => {
    const r = G.landmarks.list.find((q) => q.type === 'ferris_wheel');
    const p = G.player;
    p.teleport(r.cx + Math.sin(r.yaw) * (r.d * 0.5 + 6), NaN, r.cz + Math.cos(r.yaw) * (r.d * 0.5 + 6), r.yaw + Math.PI);
    for (let i = 0; i < 8; i++) {
      G.debug.settle(30000);
      if (G.landmarks.get(r.poi.id).lod === 0) break;
      G.debug.advance(0.5, { render: false });
    }
    const u0 = G.landmarks.uses(r.poi.id).find((u) => u.kind === 'ride');
    if (!u0) return { error: 'no ride use' };
    p.teleport(u0.x, NaN, u0.z, u0.yaw);
    G.debug.settle(30000);
    G.debug.advance(0.5, { render: false });
    let rideEvent = 0;
    const off = G.events.on('landmark:ride', () => rideEvent++);
    const ok = G.landmarks.use(r.poi.id, 'ride');
    const r1 = G.landmarks.riding;
    const y1 = p.pos.y;
    const x1 = p.pos.x;
    const z1 = p.pos.z;
    const state1 = p.state;
    G.debug.advance(20, { render: false });
    const r2 = G.landmarks.riding;
    const y2 = p.pos.y;
    const moved = Math.hypot(p.pos.x - x1, y2 - y1, p.pos.z - z1);
    G.landmarks.stopRide();
    G.debug.advance(0.5, { render: false });
    const r3 = G.landmarks.riding;
    if (typeof off === 'function') off();
    return {
      ok, riding: !!r1, state1, y1: +y1.toFixed(2), y2: +y2.toFixed(2), moving: !!r2 && y2 - y1 > 2 && moved > 8, moved: +moved.toFixed(1),
      after: !!r3, stateAfter: p.state, dist: +Math.hypot(p.pos.x - u0.x, p.pos.z - u0.z).toFixed(1), yAfter: +(p.pos.y - u0.y).toFixed(2), rideEvent,
      errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 3),
    };
  });
  h.log('ride: ' + JSON.stringify(ride));
  h.assert(!ride.error && ride.ok && ride.riding, 'ferris wheel ride starts (riding set)');
  h.assert(ride.moving, 'the gondola carries the player up and around (' + ride.y1 + ' → ' + ride.y2 + ', ' + ride.moved + ' m)');
  h.assert(!ride.after && ride.stateAfter === 'foot' && ride.dist < 12 && Math.abs(ride.yAfter) < 3, 'stopRide puts the player back on the platform on foot (' + ride.stateAfter + ', ' + ride.dist + ' m, dy ' + ride.yAfter + ')');

  // ---- blessing, binoculars, tower climb, onsen soak ------------------------------------------------------
  const acts = await h.evalG(async (G) => {
    const L = G.landmarks;
    const p = G.player;
    const goTo = (type) => {
      const r = L.list.find((q) => q.type === type);
      const fx = Math.sin(r.yaw);
      const fz = Math.cos(r.yaw);
      const off = r.lotless ? 0 : r.d * 0.5 + 4;
      p.teleport(r.cx + fx * off, NaN, r.cz + fz * off, r.yaw + Math.PI);
      for (let i = 0; i < 8; i++) {
        G.debug.settle(30000);
        if (L.get(r.poi.id).lod === 0) break;
        G.debug.advance(0.5, { render: false });
      }
      G.debug.advance(0.6, { render: false });
      return r;
    };
    const out = {};
    // shrine: お参り → blessing (health back up, event)
    const sh = goTo('shrine');
    p.setInvincible(false);
    if (typeof p.takeDamage === 'function') p.takeDamage(40, { type: 'test' });
    else p.health = Math.max(1, p.health - 40);
    const h0 = p.health;
    let ev = 0;
    const off = G.events.on('landmark:blessing', () => ev++);
    out.pray = L.use(sh.poi.id, 'pray');
    if (typeof off === 'function') off();
    out.blessed = L.blessed;
    out.healed = p.health > h0;
    out.blessEvent = ev;
    p.setInvincible(true);
    // viewpoint binoculars → scenic camera, then back
    const vp = goTo('viewpoint');
    out.scope = L.use(vp.poi.id, 'binoculars');
    G.debug.advance(0.5, { render: false });
    out.scenic = !!L.scenic;
    L.stopScenic();
    G.debug.advance(0.3, { render: false });
    out.scenicAfter = !!L.scenic;
    // radio tower: climb to the first platform, then down
    const rt = goTo('radio_tower');
    const yBase = p.pos.y;
    out.climb = L.use(rt.poi.id, 'climb', 0);
    G.debug.advance(0.5, { render: false });
    out.climbDy = +(p.pos.y - yBase).toFixed(1);
    out.down = L.use(rt.poi.id, 'down', 0);
    G.debug.advance(0.5, { render: false });
    out.downDy = +(p.pos.y - yBase).toFixed(1);
    // onsen: stand in a pool, health comes back
    const on = goTo('onsen');
    const sp = L.spots(on.poi.id);
    const pool = sp && (sp.pool || sp.soak || sp.bath);
    if (pool && pool[0]) {
      p.setInvincible(false);
      if (typeof p.takeDamage === 'function') p.takeDamage(30, { type: 'test' });
      const hs = p.health;
      p.teleport(pool[0].x, pool[0].y + 0.3, pool[0].z, 0);
      G.debug.advance(3, { render: false });
      out.soakGain = +(p.health - hs).toFixed(1);
      p.setInvincible(true);
    } else out.soakGain = 'no pool spot';
    if (typeof p.heal === 'function') p.heal(1000);
    out.errors = G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 3);
    return out;
  });
  h.log('interactions: ' + JSON.stringify(acts));
  h.assert(acts.pray && acts.blessed && acts.healed && acts.blessEvent === 1, 'お参り blesses the player (health back, landmark:blessing)');
  h.assert(acts.scope && acts.scenic && !acts.scenicAfter, 'coin binoculars open and close the scenic view');
  h.assert(acts.climb && acts.climbDy > 30 && acts.down && Math.abs(acts.downDy) < 3, 'radio tower ladder climbs to the platform and back (' + acts.climbDy + ' / ' + acts.downDy + ')');
  h.assert(typeof acts.soakGain === 'number' && acts.soakGain > 5, 'soaking in the onsen heals (' + acts.soakGain + ')');

  // ---- far shells: skyline pieces exist at LOD1 / LOD2 --------------------------------------------------
  const far = await h.evalG((G) => {
    const r = G.landmarks.list.find((q) => q.type === 'ferris_wheel');
    G.debug.teleport(r.cx + 700, r.cz);
    G.debug.settle(30000);
    G.debug.advance(0.5, { render: false });
    const a = G.landmarks.get(r.poi.id);
    const t = G.landmarks.list.find((q) => q.type === 'lighthouse');
    G.debug.teleport(t.cx - 600, t.cz);
    G.debug.settle(30000);
    G.debug.advance(0.5, { render: false });
    const b = G.landmarks.get(t.poi.id);
    return { wheel: a.lod, light: b.lod, beam: G.landmarks.anims(t.poi.id).map((x) => x.kind) };
  });
  h.log('far: ' + JSON.stringify(far));
  h.assert(far.wheel >= 1 && far.light >= 1, 'ferris wheel / lighthouse keep a far shell (' + far.wheel + ', ' + far.light + ')');
  h.assert(far.beam.includes('beam'), 'the lighthouse beam keeps turning on the far shell');

  // ---- memory plateau over a round trip ------------------------------------------------------------------
  const mem = await h.evalG((G) => {
    const types = ['airport_terminal', 'container_port', 'ferris_wheel', 'stadium', 'military_base'];
    const recs = types.map((t) => G.landmarks.list.find((r) => r.type === t)).filter(Boolean);
    const rows = [];
    for (let k = 0; k < 2; k++) {
      for (const r of recs) {
        G.debug.teleport(r.cx, r.cz);
        G.debug.settle(30000);
        G.debug.advance(0.5, { render: true });
        const st = G.landmarks.stats();
        const ds = G.debug.stats();
        rows.push({ active: st.active, geos: ds.geometries, col: st.colliders, anims: st.anims, uses: st.uses, heap: ds.heapMB });
      }
    }
    return rows;
  });
  const half = mem.length / 2;
  const a = mem[half - 1];
  const b = mem[mem.length - 1];
  h.log('memory: ' + JSON.stringify(mem));
  h.assert(b.active <= a.active * 1.25 + 4 && b.anims <= a.anims * 1.25 + 4 && b.uses <= a.uses * 1.25 + 8, 'landmark items / anims / uses plateau (' + a.active + '→' + b.active + ', ' + a.anims + '→' + b.anims + ', ' + a.uses + '→' + b.uses + ')');
  h.assert(b.geos <= a.geos * 1.3 + 40, 'scene geometries plateau (' + a.geos + '→' + b.geos + ')');
  h.assert(b.col < 3000, 'collider count bounded (' + b.col + ')');

  await h.evalG((G) => {
    const r = G.landmarks.list.find((q) => q.type === 'ferris_wheel');
    G.debug.setTime(20.5);
    G.debug.teleport(r.cx, r.cz + r.d * 0.5 + 30);
    G.debug.settle(30000);
    G.debug.cam(r.cx + 70, r.y + 40, r.cz + r.d * 0.5 + 110, r.cx, r.y + 30, r.cz);
    G.debug.advance(0.5);
  });
  await h.shot('landmarks2-ferris-night');
  await h.evalG((G) => {
    G.debug.camRelease();
    G.debug.setTime(12);
  });

  // ---- night lighting at q=low: LOD0 ends at 160 m, the far shells must keep the lamps -------------------
  const low = await h.evalG((G) => {
    const prevQ = G.quality.level;
    G.quality.set('low');
    G.debug.setTime(21.5);
    const out = { prevQ, rows: [] };
    for (const type of ['ferris_wheel', 'shrine']) {
      const r = G.landmarks.list.find((q) => q.type === type);
      if (!r) continue;
      const row = { type };
      for (const [k, dist] of [['near', 30], ['far', 300]]) {
        G.debug.teleport(r.cx, r.cz + r.d * 0.5 + dist);
        G.debug.settle(30000);
        G.debug.advance(0.3);
        const g = G.landmarks.get(r.poi ? r.poi.id : r.id);
        row[k] = g ? { lod: g.lod, lit: g.lit } : null;
        if (k === 'near') row.lighting = G.landmarks.lighting;
      }
      out.rows.push(row);
    }
    return out;
  });
  h.log('night q=low: ' + JSON.stringify(low));
  for (const row of low.rows) {
    const L = row.lighting || {};
    h.assert(L.night > 0.8 && L.glowNight > 1 && L.poolK > 0.3 && L.pools > 0, row.type + ': night glow + light pools on at q=low (' + JSON.stringify(L) + ')');
    h.assert(row.near && row.near.lod === 0 && row.near.lit > 0, row.type + ': lit at LOD0 (' + JSON.stringify(row.near) + ')');
    h.assert(row.far && row.far.lod >= 1 && row.far.lit >= Math.max(1, row.near.lit * 0.5), row.type + ': the LOD1 shell keeps at least half of the lamps (' + JSON.stringify(row.far) + ' vs ' + row.near.lit + ')');
  }
  await h.evalG((G, q) => {
    G.quality.set(q || 'high');
    G.debug.setTime(12);
  }, low.prevQ);

  const errs = await h.errors();
  h.assert(errs.length === 0, 'no runtime errors (' + errs.map((e) => e.msg).slice(0, 3).join('; ') + ')');
}
