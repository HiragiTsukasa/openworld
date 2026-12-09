// Landmarks stage 1 (G.landmarks / G.interiors; src/world/landmarks.js, interiors.js, lm_*.js):
// every civic / service / shop type generates at LOD0 without errors near the player, door /
// clerk / counter spots lie inside the lot and the interiors register, doors open on approach and
// their colliders follow, the player walks into a konbini (simulated input → interior:enter /
// exit), a car ploughs through the konbini glass front, garage shutters roll up for the player,
// a gas pump explodes, and the data plateaus over a round trip of teleports.
//
// Positions come from POI queries, never hard-coded. Screenshot: shots/landmarks-konbini.

export const timeout = 600;

const TYPES = ['convenience_store', 'gun_shop', 'clothing_shop', 'bank', 'casino', 'hospital', 'police_station', 'fire_station', 'gas_station', 'car_dealer', 'mod_garage', 'paint_shop', 'parking', 'helipad', 'taxi_stand', 'bus_stop'];
const INTERIOR = ['convenience_store', 'gun_shop', 'clothing_shop', 'bank', 'casino', 'hospital', 'police_station', 'gas_station', 'car_dealer', 'mod_garage', 'paint_shop'];

export default async (page, h) => {
  try {
    await run(page, h);
  } finally {
    // leave the session as the next scenario expects it
    await h.evalG((G) => {
      const s = window.__lmSmoke || {};
      G.input.simulate(null);
      G.debug.camRelease();
      const p = G.player;
      if (p.state === 'vehicle') p.exitVehicle({ instant: true });
      p.setInvincible(false);
      G.landmarks.spawnVehicles = !!s.spawnVehicles;
      if (G.landmarks.reset) G.landmarks.reset();
      if (G.vehicles && G.vehicles.clear) G.vehicles.clear();
      if (G.traffic && G.traffic.setDensity && s.density !== undefined) G.traffic.setDensity(s.density);
      if (s.ambient !== undefined) G.npcs.ambient = s.ambient;
      delete window.__lmSmoke;
    });
  }
};

async function run(page, h) {
  // ---- setup ---------------------------------------------------------------------------------------
  const setup = await h.evalG((G) => {
    G.debug.setTime(12);
    G.debug.setWeather('clear');
    window.__lmSmoke = { spawnVehicles: G.landmarks.spawnVehicles, ambient: G.npcs.ambient, density: G.traffic && G.traffic.stats ? G.traffic.stats().density : undefined };
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    if (G.vehicles && G.vehicles.clear) G.vehicles.clear();
    if (G.npcs && G.npcs.clear) G.npcs.clear();
    G.npcs.ambient = false;
    G.landmarks.spawnVehicles = true;
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    p.setInvincible(true);
    G.debug.errors.length = 0;
    const L = G.landmarks;
    const I = G.interiors;
    const needL = ['get', 'spots', 'at', 'nearest', 'breakGlass', 'explodePump', 'doorState', 'shutterState', 'panes', 'pumps', 'vehiclesOf', 'stats'];
    const needI = ['at', 'inside', 'forPoi', 'spots', 'clerkSpot', 'counterSpot', 'doorSpot', 'register', 'unregister'];
    return {
      missingL: !L ? ['G.landmarks'] : needL.filter((k) => typeof L[k] !== 'function'),
      missingI: !I ? ['G.interiors'] : needI.filter((k) => typeof I[k] !== 'function'),
      records: L && L.list ? L.list.length : 0,
    };
  });
  h.assert(setup.missingL.length === 0, 'G.landmarks API complete (missing: ' + setup.missingL.join(', ') + ')');
  h.assert(setup.missingI.length === 0, 'G.interiors API complete (missing: ' + setup.missingI.join(', ') + ')');
  h.assert(setup.records >= 100, 'landmark records indexed from the POIs (' + setup.records + ')');

  // ---- every stage-1 type builds at LOD0 near the player ---------------------------------------------
  const built = await h.evalG(
    async (G, a) => {
      const rows = [];
      const RAY = G.physics.GROUPS.STATIC;
      for (const type of a.types) {
        const pois = G.world.poisOfType(type).slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z));
        const poi = pois[0];
        if (!poi) {
          rows.push({ type, missing: true });
          continue;
        }
        const errs0 = G.debug.errors.length;
        const st0 = G.landmarks.stats();
        let rec = G.landmarks.get(poi.id);
        const b = rec.bounds;
        const fx = Math.sin(b.yaw);
        const fz = Math.cos(b.yaw);
        G.debug.teleport(b.cx + fx * (b.d * 0.5 + 6), b.cz + fz * (b.d * 0.5 + 6));
        for (let i = 0; i < 8; i++) {
          G.debug.settle(30000);
          rec = G.landmarks.get(poi.id);
          if (rec.lod === 0) break;
          G.debug.advance(0.5, { render: false });
          await new Promise((r) => setTimeout(r, 0));
        }
        // a second of simulation: doors settle, service vehicles / display cars spawn
        G.debug.advance(1.2, { render: false });
        const st1 = G.landmarks.stats();
        // spots → lot frame
        const c = Math.cos(b.yaw);
        const s = Math.sin(b.yaw);
        const local = (p) => {
          const dx = p.x - b.cx;
          const dz = p.z - b.cz;
          return { x: dx * c - dz * s, z: dx * s + dz * c, y: p.y - b.y };
        };
        const kinds = {};
        let outside = 0;
        let floating = 0;
        for (const k in rec.spots) {
          kinds[k] = rec.spots[k].length;
          for (const sp of rec.spots[k]) {
            const l = local(sp);
            if (Math.abs(l.x) > b.w * 0.5 + 1.5 || Math.abs(l.z) > b.d * 0.5 + 1.5) outside++;
            if (k !== 'helipad' && k !== 'deck' && (l.y < -1.5 || l.y > 3)) floating++;
          }
        }
        // colliders: a ray from the sky over the lot centre hits a landmark collider (roof / pad /
        // floor) for everything that is built from boxes; a ray at the clerk hits the floor
        const hitDown = (x, z) => {
          const hit = G.physics.raycast({ x, y: b.y + 60, z }, { x: 0, y: -1, z: 0 }, 120, { groups: RAY });
          return hit && hit.entity && hit.entity.landmark ? +(hit.point.y - b.y).toFixed(2) : null;
        };
        const door = rec.spots.door && rec.spots.door[0];
        const clerk = rec.spots.clerk && rec.spots.clerk[0];
        // the clerk stands on solid ground (lot floor or a raised podium), under the ceiling
        const floorUnder = (sp) => {
          const hit = G.physics.raycast({ x: sp.x, y: sp.y + 1.5, z: sp.z }, { x: 0, y: -1, z: 0 }, 4, { groups: RAY | G.physics.GROUPS.TERRAIN });
          return hit ? +(hit.point.y - sp.y).toFixed(2) : null;
        };
        const row = {
          type, id: poi.id, lod: rec.lod, built: rec.built, kinds, outside, floating,
          interiors: G.interiors.forPoi(poi.id).length,
          errors: G.debug.errors.slice(errs0).map((e) => e.msg + ' @' + e.system),
          ms: +(st1.buildMs - st0.buildMs).toFixed(1), worst: st1.byType[type] ? +st1.byType[type].worst.toFixed(1) : 0,
          roofHit: clerk ? hitDown(clerk.x, clerk.z) : rec.spots.bay ? hitDown(rec.spots.bay[0].x, rec.spots.bay[0].z - 0) : hitDown(b.cx, b.cz - fz * 2),
          clerkFloor: clerk ? floorUnder(clerk) : null,
          doorHasCollider: null,
          vehicles: G.landmarks.vehiclesOf(poi.id).length,
        };
        if (door && G.landmarks.doorState(poi.id).length) {
          // nobody near: the door is shut and blocks a horizontal ray through the door line (the
          // door spot itself stands 1.4 m outside); the player at the door opens it
          const lx = Math.sin(door.yaw);
          const lz = Math.cos(door.yaw);
          const dl = G.landmarks.doorState(poi.id)[0];
          G.player.teleport(door.x - lx * 9, NaN, door.z - lz * 9, door.yaw);
          G.debug.advance(1.5, { render: false });
          const from = { x: dl.x - lx * 1.2, y: door.y + 1.2, z: dl.z - lz * 1.2 };
          const dir = { x: lx, y: 0, z: lz };
          const h0 = G.physics.raycast(from, dir, 2.4, { groups: RAY });
          G.player.teleport(door.x - lx * 1.0, NaN, door.z - lz * 1.0, door.yaw);
          G.debug.advance(1.5, { render: false });
          const h1 = G.physics.raycast(from, dir, 2.4, { groups: RAY });
          const ds = G.landmarks.doorState(poi.id)[0];
          row.doorClosedBlocked = !!h0;
          row.doorOpen = +ds.open.toFixed(2);
          row.doorOpenBlocked = !!h1;
        }
        rows.push(row);
      }
      return rows;
    },
    { types: TYPES }
  );
  const have = built.filter((r) => !r.missing);
  h.log('types: ' + have.map((r) => r.type + ':' + r.lod + '/' + Object.keys(r.kinds).join('+') + (r.interiors ? '/int' + r.interiors : '') + (r.vehicles ? '/veh' + r.vehicles : '')).join(' '));
  h.assert(have.length >= 15, 'POIs exist for the stage-1 types (' + have.length + '/' + TYPES.length + ')');
  for (const r of have) {
    h.assert(r.built && r.lod === 0, r.type + ' built at LOD0 (lod ' + r.lod + ')');
    h.assert(r.errors.length === 0, r.type + ' generated without errors (' + r.errors.join('; ') + ')');
    h.assert(r.outside === 0 && r.floating === 0, r.type + ' spots inside the lot and on the floor (' + r.outside + ' outside, ' + r.floating + ' floating)');
    if (INTERIOR.includes(r.type)) {
      h.assert(r.kinds.door >= 1 && r.kinds.clerk >= 1 && r.kinds.counter >= 1, r.type + ' has door / clerk / counter spots (' + JSON.stringify(r.kinds) + ')');
      h.assert(r.interiors >= 1, r.type + ' registered an interior');
      h.assert(r.clerkFloor !== null && Math.abs(r.clerkFloor) < 0.6, r.type + ' clerk spot stands on solid floor (' + r.clerkFloor + ')');
    }
    if (r.doorOpen !== undefined) {
      h.assert(r.doorClosedBlocked, r.type + ' closed door blocks (collider present)');
      h.assert(r.doorOpen > 0.9 && !r.doorOpenBlocked, r.type + ' door opens for the player and its collider lifts (open ' + r.doorOpen + ')');
    }
    if (!['parking', 'taxi_stand', 'bus_stop', 'helipad'].includes(r.type)) h.assert(r.roofHit !== null && r.roofHit > 2, r.type + ' roof collider over the interior (' + r.roofHit + ')');
  }
  // Wall-clock budget, measured per type (the global worstMs also holds every slice since boot,
  // whatever ran then). A slice over budget must reproduce: rebuild that type once from afar (a GC
  // pause, a shader compile or a busy test machine lands in a random slice, a heavy build step
  // lands there again) — same rule as 57_landmarks2.
  for (const r of have) {
    if (!(r.worst >= 40)) continue;
    r.firstWorst = r.worst;
    r.worst = await h.evalG(async (G, a) => {
      const b0 = G.landmarks.get(a.id).bounds;
      let far = null;
      let fd = 0;
      for (const o of G.landmarks.list) {
        const d = Math.hypot(o.cx - b0.cx, o.cz - b0.cz);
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
      const fx = Math.sin(b0.yaw);
      const fz = Math.cos(b0.yaw);
      G.debug.teleport(b0.cx + fx * (b0.d * 0.5 + 6), b0.cz + fz * (b0.d * 0.5 + 6));
      for (let i = 0; i < 8; i++) {
        G.debug.settle(30000);
        if (G.landmarks.get(a.id).lod === 0) break;
        G.debug.advance(0.5, { render: false });
        await new Promise((res) => setTimeout(res, 0));
      }
      G.debug.advance(1.0, { render: false });
      const b2 = G.landmarks.stats().byType[a.type];
      return b2 ? +b2.worst.toFixed(1) : 0;
    }, { id: r.id, type: r.type });
    h.log(r.type + ': build slice ' + r.firstWorst + ' ms over budget, re-measured ' + r.worst + ' ms');
  }
  const worst = Math.max(...have.map((r) => r.worst));
  h.assert(worst < 40, 'worst landmark build slice under 40 ms (' + worst + ')');
  const hosp = have.find((r) => r.type === 'hospital');
  if (hosp) h.assert(hosp.kinds.helipad >= 1 && hosp.vehicles >= 1, 'hospital has a roof helipad and an ambulance (' + JSON.stringify(hosp.kinds) + ', ' + hosp.vehicles + ' vehicles)');
  const gas = have.find((r) => r.type === 'gas_station');
  if (gas) h.assert(gas.kinds.pump >= 2, 'gas station has pumps (' + gas.kinds.pump + ')');
  const dealer = have.find((r) => r.type === 'car_dealer');
  if (dealer) h.assert(dealer.vehicles >= 2, 'car dealer shows display cars (' + dealer.vehicles + ')');

  // ---- konbini walk-in with simulated input ----------------------------------------------------------
  const walk = await h.evalG((G) => {
    const poi = G.world.poisOfType('convenience_store').slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
    const rec = G.landmarks.get(poi.id);
    const b = rec.bounds;
    G.debug.teleport(b.cx + Math.sin(b.yaw) * (b.d * 0.5 + 6), b.cz + Math.cos(b.yaw) * (b.d * 0.5 + 6));
    G.debug.settle(30000);
    const door = G.interiors.doorSpot(poi.id);
    const clerk = G.interiors.clerkSpot(poi.id);
    const counter = G.interiors.counterSpot(poi.id);
    const events = [];
    const off1 = G.events.on('interior:enter', (e) => events.push('enter:' + (e.poi && e.poi.id)));
    const off2 = G.events.on('interior:exit', (e) => events.push('exit:' + (e.poi && e.poi.id)));
    const lx = Math.sin(door.yaw);
    const lz = Math.cos(door.yaw);
    const p = G.player;
    if (p.state !== 'foot') p.setState('foot');
    p.teleport(door.x - lx * 4.0, NaN, door.z - lz * 4.0, door.yaw);
    G.cameraRig.yaw = door.yaw;
    G.cameraRig.pitch = 0.15;
    G.debug.advance(0.3, { render: false });
    const wasIn0 = !!G.interiors.current;
    G.input.simulate({ move: { x: 0, y: 1 } });
    let steps = 0;
    let inAt = -1;
    for (; steps < 60 * 6; steps++) {
      G.debug.advance(1 / 60, { render: false });
      if (inAt < 0 && G.interiors.current && G.interiors.current.poi && G.interiors.current.poi.id === poi.id) inAt = steps;
      if (inAt >= 0 && steps > inAt + 45) break;
    }
    G.input.simulate(null);
    const inside = G.interiors.current ? G.interiors.current.poi.id : null;
    const pin = { x: p.pos.x, z: p.pos.z };
    const nearCounter = counter ? Math.hypot(p.pos.x - counter.x, p.pos.z - counter.z) : null;
    const atPos = G.interiors.at(p.pos.x, p.pos.z, p.pos.y + 0.9);
    const lmAt = G.landmarks.at(p.pos.x, p.pos.z);
    // the counter is a `shop` entity the interaction system can offer
    let shop = 0;
    if (counter) for (const e of G.entities.all) if (e.type === 'shop' && e.poi && e.poi.id === poi.id && e.alive !== false && Math.hypot(e.pos.x - counter.x, e.pos.z - counter.z) < 1.5) shop++;
    // walk back out
    G.input.simulate({ move: { x: 0, y: -1 } });
    for (let i = 0; i < 60 * 5; i++) {
      G.debug.advance(1 / 60, { render: false });
      if (!G.interiors.current) break;
    }
    G.input.simulate(null);
    off1();
    off2();
    return { id: poi.id, wasIn0, inAt, inside, events, nearCounter, atPos: !!atPos, lmAt: lmAt ? lmAt.poi.id : null, shop, pin, door: { x: door.x, z: door.z }, clerk: !!clerk, after: G.interiors.current ? 1 : 0, errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
  });
  h.log('walk-in: ' + JSON.stringify(walk));
  h.assert(!walk.wasIn0 && walk.inAt >= 0 && walk.inside === walk.id, 'the player walks through the sliding door into the konbini (' + walk.inAt + ' steps)');
  h.assert(walk.events[0] === 'enter:' + walk.id, 'interior:enter fired with the POI (' + walk.events.join(',') + ')');
  h.assert(walk.atPos && walk.lmAt === walk.id, 'G.interiors.at / G.landmarks.at agree inside');
  h.assert(walk.nearCounter !== null && walk.nearCounter < 9, 'counter spot is inside and reachable (' + (walk.nearCounter && walk.nearCounter.toFixed(1)) + ' m)');
  h.assert(walk.shop === 1, 'the counter registers one shop entity for the interaction system (' + walk.shop + ')');
  h.assert(walk.events.includes('exit:' + walk.id) && walk.after === 0, 'interior:exit fired when walking back out');
  h.assert(walk.errors.length === 0, 'no errors during the walk-in (' + walk.errors.join('; ') + ')');

  // ---- browsing customers: spawned inside at the browse spots near, despawned when far ----------
  const cust = await h.evalG((G, id) => {
    const rec = G.landmarks.get(id);
    const b = rec.bounds;
    const errs0 = G.debug.errors.length;
    G.landmarks.spawnCustomers = true;
    G.player.teleport(b.cx + Math.sin(b.yaw) * (b.d * 0.5 + 5), NaN, b.cz + Math.cos(b.yaw) * (b.d * 0.5 + 5), b.yaw + Math.PI);
    G.debug.advance(1.6, { render: false });
    const mine = () => G.npcs.list.filter((n) => n.alive && n.isCustomer && n.shopAt && n.shopAt.id === id);
    const near = mine();
    const inside = near.filter((n) => {
      const def = G.interiors.at(n.pos.x, n.pos.z, n.pos.y + 0.9);
      return def && def.poi && def.poi.id === id;
    }).length;
    const browse = (G.landmarks.spots(id).browse || []).length;
    G.player.teleport(b.cx + 160, NaN, b.cz + 160, 0);
    G.debug.advance(1.6, { render: false });
    const after = mine().length;
    G.landmarks.spawnCustomers = false;
    return { browse, near: near.length, inside, after, errors: G.debug.errors.slice(errs0).map((e) => e.msg + ' @' + e.system) };
  }, walk.id);
  h.log('customers: ' + JSON.stringify(cust));
  h.assert(cust.browse >= 2 && cust.near >= 1 && cust.inside === cust.near, 'konbini customers spawn at browse spots inside the interior (' + cust.near + '/' + cust.browse + ', inside ' + cust.inside + ')');
  h.assert(cust.after === 0 && cust.errors.length === 0, 'customers are despawned when the player leaves (' + cust.after + ' left; ' + cust.errors.join('; ') + ')');

  // screenshot from the door, looking at the counter
  await h.evalG((G, a) => {
    const d = a.door;
    const door = G.interiors.doorSpot(a.id);
    const lx = Math.sin(door.yaw);
    const lz = Math.cos(door.yaw);
    G.player.teleport(d.x + lx * 2.5, NaN, d.z + lz * 2.5, door.yaw);
    G.debug.cam(d.x + lx * 0.5, door.y + 1.7, d.z + lz * 0.5, d.x + lx * 8, door.y + 1.0, d.z + lz * 8);
    G.debug.advance(0.3);
  }, { door: walk.door, id: walk.id });
  await h.shot('landmarks-konbini');
  await h.evalG((G) => G.debug.camRelease());

  // ---- glass: breakGlass + a car through the konbini front --------------------------------------------
  const crash = await h.evalG((G, a) => {
    const poi = G.world.pois.find((q) => q.id === a.id);
    const rec = G.landmarks.get(poi.id);
    const b = rec.bounds;
    const door = rec.spots.door[0];
    const lx = Math.sin(door.yaw);
    const lz = Math.cos(door.yaw);
    const panes0 = G.landmarks.panes(poi.id);
    // a pane away from the door
    const far = panes0.slice().sort((p, q) => Math.hypot(q.x - door.x, q.z - door.z) - Math.hypot(p.x - door.x, p.z - door.z))[0];
    const okBreak = far ? G.landmarks.breakGlass({ x: far.x, y: far.y, z: far.z }, { type: 'bullet' }) : false;
    const broken1 = G.landmarks.panes(poi.id).filter((p) => p.broken).length;
    // the car
    const p = G.player;
    p.teleport(door.x - lx * 20, NaN, door.z - lz * 20, door.yaw);
    G.debug.advance(0.5, { render: false });
    const car = G.vehicles.spawn('sedan', { pos: { x: door.x - lx * 16, z: door.z - lz * 16 }, yaw: door.yaw, engineOn: true });
    if (!car) return { error: 'no car' };
    p.enterVehicle(car, 0, { instant: true });
    G.input.simulate({ throttle: 1 });
    let maxIn = -99;
    const front = (x, z) => (x - door.x) * lx + (z - door.z) * lz; // metres past the front line
    for (let i = 0; i < 20; i++) {
      if (car.body) {
        const v = car.body.linvel();
        if (Math.hypot(v.x, v.z) < 8 && front(car.pos.x, car.pos.z) < 0) car.body.setLinvel({ x: lx * 10, y: v.y, z: lz * 10 }, true);
      }
      G.debug.advance(0.2);
      maxIn = Math.max(maxIn, front(car.pos.x, car.pos.z));
    }
    G.input.simulate(null);
    const broken2 = G.landmarks.panes(poi.id).filter((p) => p.broken).length;
    const ds = G.landmarks.doorState(poi.id)[0];
    p.exitVehicle({ instant: true });
    G.vehicles.despawn(car);
    return { okBreak, broken1, broken2, panes: panes0.length, maxIn: +maxIn.toFixed(2), doorBroken: !!(ds && ds.broken), stats: G.landmarks.stats(), errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
  }, { id: walk.id });
  h.log('crash: ' + JSON.stringify(crash));
  h.assert(!crash.error && crash.panes >= 6, 'konbini front is made of panes (' + crash.panes + ')');
  h.assert(crash.okBreak && crash.broken1 === 1, 'breakGlass(point) shatters one pane');
  h.assert(crash.maxIn > -0.5, 'the car reaches the glass line (' + crash.maxIn + ' m past the front)');
  h.assert(crash.broken2 > crash.broken1 || crash.doorBroken, 'the car breaks the front (panes ' + crash.broken2 + ', door broken ' + crash.doorBroken + ')');
  h.assert(crash.errors.length === 0, 'no errors during the crash (' + crash.errors.join('; ') + ')');

  // ---- shutters roll up for the player / a vehicle -----------------------------------------------------
  const shut = await h.evalG((G) => {
    const poi = G.world.poisOfType('mod_garage').slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
    if (!poi) return { missing: true };
    const rec = G.landmarks.get(poi.id);
    const b = rec.bounds;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    G.debug.teleport(b.cx + fx * (b.d * 0.5 + 30), b.cz + fz * (b.d * 0.5 + 30));
    for (let i = 0; i < 6 && G.landmarks.get(poi.id).lod !== 0; i++) {
      G.debug.settle(30000);
      G.debug.advance(0.5, { render: false });
    }
    G.debug.advance(1, { render: false });
    const s0 = G.landmarks.shutterState(poi.id);
    const bay = rec.spots.bay && rec.spots.bay[0];
    if (!bay) return { noBay: true, s0 };
    G.player.teleport(bay.x + fx * 3.0, NaN, bay.z + fz * 3.0, b.yaw + Math.PI);
    G.debug.advance(3, { render: false });
    const s1 = G.landmarks.shutterState(poi.id);
    G.player.teleport(bay.x + fx * 30, NaN, bay.z + fz * 30, b.yaw);
    G.debug.advance(4, { render: false });
    const s2 = G.landmarks.shutterState(poi.id);
    return { id: poi.id, s0: s0.map((s) => [+s.open.toFixed(2), s.hasCollider]), s1: s1.map((s) => [+s.open.toFixed(2), s.hasCollider]), s2: s2.map((s) => [+s.open.toFixed(2), s.hasCollider]) };
  });
  h.log('shutters: ' + JSON.stringify(shut));
  if (!shut.missing) {
    h.assert(!shut.noBay && shut.s0.length >= 1 && shut.s0.every((s) => s[0] === 0 && s[1]), 'garage shutters start closed with colliders');
    h.assert(shut.s1.some((s) => s[0] > 0.9 && !s[1]), 'the shutter in front of the player rolls up and its collider goes');
    h.assert(shut.s2.every((s) => s[0] < 0.2), 'shutters close again when nobody is near');
  }

  // ---- vehicle service points: garage bay (service:enter / use / exit) and fuel pumps ------------------
  const svc = await h.evalG((G) => {
    const poi = G.world.poisOfType('mod_garage').slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
    if (!poi) return { missing: true };
    const rec = G.landmarks.get(poi.id);
    const b = rec.bounds;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    G.debug.teleport(b.cx + fx * (b.d * 0.5 + 12), b.cz + fz * (b.d * 0.5 + 12));
    for (let i = 0; i < 6 && G.landmarks.get(poi.id).lod !== 0; i++) {
      G.debug.settle(30000);
      G.debug.advance(0.5, { render: false });
    }
    const bay = G.landmarks.spots(poi.id).bay[0];
    const events = [];
    const on = (name) => {
      const fn = (ev) => events.push(name + ':' + ev.kind + ':' + (ev.poi ? ev.poi.id : '?') + ':' + (ev.vehicle ? 'veh' : 'none'));
      G.events.on(name, fn);
      return () => G.events.off(name, fn);
    };
    const offs = [on('service:enter'), on('service:exit'), on('service:use')];
    const before = G.landmarks.service;
    const at = G.landmarks.serviceAt(bay);
    const car = G.vehicles.spawn('sedan', { pos: { x: bay.x, z: bay.z }, yaw: bay.yaw });
    if (!car) return { noCar: true };
    G.player.enterVehicle(car, 0, { instant: true });
    G.debug.advance(1.0, { render: false });
    const cur = G.landmarks.service;
    const ent = cur ? cur.entity : null;
    const list = ent ? ent.getInteractions(G.player) : null;
    const label = list && list[0] ? list[0].label : null;
    const inRegistry = ent ? G.entities.query(car.pos, 8, 'shop').includes(ent) : false;
    if (list && list[0]) list[0].action(G.player);
    G.player.exitVehicle({ instant: true });
    G.vehicles.despawn(car);
    G.debug.advance(0.6, { render: false });
    const after = G.landmarks.service;
    for (const off of offs) off();
    // fuel pumps answer serviceAt as well
    const gas = G.world.poisOfType('gas_station').slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
    let fuel = null;
    if (gas) {
      const gb = G.landmarks.get(gas.id).bounds;
      G.debug.teleport(gb.cx + Math.sin(gb.yaw) * (gb.d * 0.5 + 6), gb.cz + Math.cos(gb.yaw) * (gb.d * 0.5 + 6));
      for (let i = 0; i < 6 && G.landmarks.get(gas.id).lod !== 0; i++) {
        G.debug.settle(30000);
        G.debug.advance(0.5, { render: false });
      }
      const pump = G.landmarks.spots(gas.id).pump[0];
      const sv = G.landmarks.serviceAt(pump.x + 2.2, pump.z);
      fuel = sv ? sv.kind + ':' + sv.poi.id : null;
    }
    return { id: poi.id, gas: gas ? gas.id : null, before: !!before, at: at ? at.kind + ':' + at.index : null, cur: cur ? cur.kind : null, label, inRegistry, after: !!after, events, fuel, shops: [...G.entities.byType('shop')].length, errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
  });
  h.log('service: ' + JSON.stringify(svc));
  if (!svc.missing && !svc.noCar) {
    h.assert(!svc.before && svc.at === 'mod:0', 'serviceAt(bay) names the garage bay (' + svc.at + ')');
    h.assert(svc.cur === 'mod' && svc.label === 'カスタムする' && svc.inRegistry, 'a vehicle in the bay gets the service entity + interaction (' + svc.cur + ' / ' + svc.label + ')');
    h.assert(svc.events.join(' ') === ['service:enter:mod:' + svc.id + ':veh', 'service:use:mod:' + svc.id + ':veh', 'service:exit:mod:' + svc.id + ':veh'].join(' '), 'service:enter → use → exit events (' + svc.events.join(' ') + ')');
    h.assert(!svc.after && svc.shops === 0, 'the service entity is removed when the vehicle leaves (' + svc.shops + ' shop entities left)');
    if (svc.gas) h.assert(svc.fuel === 'fuel:' + svc.gas, 'serviceAt next to a pump offers fuel (' + svc.fuel + ')');
    h.assert(svc.errors.length === 0, 'no errors (' + svc.errors.join('; ') + ')');
  }

  // ---- parking deck: tilted ramp collider, landing and deck spots -------------------------------------
  const deck = await h.evalG((G) => {
    let best = null;
    for (const rec of G.landmarks.list) {
      if (rec.type !== 'parking' || rec.w * rec.d < 1100 || Math.min(rec.w, rec.d) < 22) continue;
      const dd = Math.hypot(rec.cx, rec.cz);
      if (!best || dd < best.dd) best = { rec, dd };
    }
    if (!best) return { missing: true };
    const rec = best.rec;
    const fx = Math.sin(rec.yaw);
    const fz = Math.cos(rec.yaw);
    G.debug.teleport(rec.cx + fx * (rec.d * 0.5 + 5), rec.cz + fz * (rec.d * 0.5 + 5));
    for (let i = 0; i < 6 && G.landmarks.get(rec.poi.id).lod !== 0; i++) {
      G.debug.settle(30000);
      G.debug.advance(0.5, { render: false });
    }
    G.debug.advance(0.5, { render: false });
    const c = Math.cos(rec.yaw);
    const s = Math.sin(rec.yaw);
    const hw = rec.w * 0.5;
    const hd = rec.d * 0.5;
    const top = hw - 6.8; // ramp top (lot frame x), see lm_types.js parking()
    const L = Math.min(14, top - (-hw + 5.3));
    const zm = hd - 4.3;
    const probe = (lx, lz) => {
      const hit = G.physics.raycast({ x: rec.cx + lx * c + lz * s, y: rec.y + 12, z: rec.cz - lx * s + lz * c }, { x: 0, y: -1, z: 0 }, 30);
      return hit ? +(hit.point.y - rec.y).toFixed(2) : null;
    };
    const spots = G.landmarks.spots(rec.poi.id).deck || [];
    return {
      id: rec.poi.id, L: +L.toFixed(1), foot: probe(top - L + 0.6, zm), mid: probe(top - L * 0.5, zm), high: probe(top - 0.6, zm), landing: probe(top + 3, zm), deck: probe(0, -2), under: probe(top - L - 3, zm),
      deckSpots: spots.length, spotY: spots[0] ? +(spots[0].y - rec.y).toFixed(2) : null,
      errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5),
    };
  });
  h.log('deck: ' + JSON.stringify(deck));
  if (!deck.missing) {
    h.assert(deck.L >= 9, 'the deck has a drive-up ramp (' + deck.L + ' m)');
    h.assert(deck.foot !== null && deck.mid !== null && deck.high !== null && deck.foot < 0.6 && Math.abs(deck.mid - 1.95) < 0.45 && deck.high > 3.2 && deck.high < 4.1, 'the ramp collider rises from the ground to the deck (' + deck.foot + ' / ' + deck.mid + ' / ' + deck.high + ')');
    h.assertNear(deck.landing, 3.9, 0.15, 'the landing is at deck height');
    h.assertNear(deck.deck, 3.9, 0.15, 'the deck slab has a collider');
    h.assert(deck.under !== null && deck.under < 0.4, 'the approach to the ramp is clear (' + deck.under + ')');
    h.assert(deck.deckSpots >= 6 && Math.abs(deck.spotY - 3.9) < 0.05, 'deck bays are exposed as spots on the deck (' + deck.deckSpots + ', y +' + deck.spotY + ')');
    h.assert(deck.errors.length === 0, 'no errors around the deck (' + deck.errors.join('; ') + ')');
  }

  // ---- a bullet through shop glass: raycast → pane entity → G.combat.dealDamage shatters it ------------
  const shotGlass = await h.evalG((G) => {
    const poi = G.world.poisOfType('clothing_shop').slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
    if (!poi || !G.combat || typeof G.combat.dealDamage !== 'function') return { missing: true };
    const rec = G.landmarks.get(poi.id);
    const b = rec.bounds;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    G.debug.teleport(b.cx + fx * (b.d * 0.5 + 4), b.cz + fz * (b.d * 0.5 + 4));
    for (let i = 0; i < 6 && G.landmarks.get(poi.id).lod !== 0; i++) {
      G.debug.settle(30000);
      G.debug.advance(0.5, { render: false });
    }
    G.debug.advance(0.5, { render: false });
    const panes = G.landmarks.panes(poi.id);
    const idx = panes.findIndex((p) => !p.broken && p.w > 1);
    if (idx < 0) return { noPane: true, panes: panes.length };
    const p = panes[idx];
    const hit = G.physics.raycast({ x: p.x + fx * 1, y: p.y, z: p.z + fz * 1 }, { x: -fx, y: 0, z: -fz }, 4);
    const ent = hit && hit.entity;
    const broken0 = G.landmarks.stats().broken;
    if (ent) G.combat.dealDamage(ent, 60, { type: 'bullet', point: hit.point, instigator: G.player, weapon: 'pistol' });
    G.debug.advance(0.3, { render: false });
    const after = G.landmarks.panes(poi.id)[idx];
    const hit2 = G.physics.raycast({ x: p.x + fx * 1, y: p.y, z: p.z + fz * 1 }, { x: -fx, y: 0, z: -fz }, 1.6);
    return { type: ent ? ent.type : null, dist: hit ? +hit.distance.toFixed(2) : null, broken: !!after.broken, delta: G.landmarks.stats().broken - broken0, open: !hit2 || hit2.distance > 1.3, errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
  });
  h.log('bullet vs glass: ' + JSON.stringify(shotGlass));
  if (!shotGlass.missing) {
    h.assert(shotGlass.type === 'structure' && Math.abs(shotGlass.dist - 1) < 0.3, 'a ray from the street hits the pane entity (' + shotGlass.type + ' at ' + shotGlass.dist + ' m)');
    h.assert(shotGlass.broken && shotGlass.delta === 1, 'bullet damage shatters exactly that pane');
    h.assert(shotGlass.open, 'the broken pane no longer blocks rays');
    h.assert(shotGlass.errors.length === 0, 'no errors (' + shotGlass.errors.join('; ') + ')');
  }

  // ---- gas pump explosion -------------------------------------------------------------------------------
  const pump = await h.evalG((G) => {
    const poi = G.world.poisOfType('gas_station').slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
    const rec = G.landmarks.get(poi.id);
    const b = rec.bounds;
    G.debug.teleport(b.cx + Math.sin(b.yaw) * (b.d * 0.5 + 12), b.cz + Math.cos(b.yaw) * (b.d * 0.5 + 12));
    for (let i = 0; i < 6 && G.landmarks.get(poi.id).lod !== 0; i++) {
      G.debug.settle(30000);
      G.debug.advance(0.5, { render: false });
    }
    const n0 = G.landmarks.pumps(poi.id).length;
    const col0 = G.landmarks.stats().colliders;
    const ok = G.landmarks.explodePump(poi.id, 0);
    G.debug.advance(1.5, { render: false });
    const after = G.landmarks.pumps(poi.id);
    return { n0, ok, broken: after.filter((p) => p.broken).length, pumpsBlown: G.landmarks.stats().pumpsBlown, errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
  });
  h.log('pump: ' + JSON.stringify(pump));
  h.assert(pump.n0 >= 2 && pump.ok && pump.broken >= 1, 'explodePump blows a pump (' + pump.broken + '/' + pump.n0 + ')');
  h.assert(pump.errors.length === 0, 'no errors from the explosion (' + pump.errors.join('; ') + ')');

  // ---- sign atlas: unused cells are recycled when the atlas is full, live ones are kept ------------------
  const atl = await h.evalG((G) => {
    const A = G.landmarks.atlas;
    if (!A) return { missing: true };
    const live = [...A.cells.values()].filter((r) => r.users > 0);
    const cap = A.cols * A.rows;
    let white = 0;
    let last = null;
    for (let i = 0; i < cap + 40; i++) {
      const r = A.sign('試験 ' + i, 'shop');
      if (r === A.white) white++;
      A.retain(r);
      A.release(r);
      last = r;
    }
    const kept = live.filter((r) => A.cells.get(r.key) === r && r.users > 0).length;
    const again = A.sign('試験 ' + (cap + 39), 'shop');
    A.flush();
    return { cap, live: live.length, kept, white, recycled: A.recycled, cells: A.cells.size, same: again === last, errors: G.debug.errors.length };
  });
  h.log('atlas: ' + JSON.stringify(atl));
  if (!atl.missing) {
    h.assert(atl.white === 0 && atl.recycled >= 40, 'a full sign atlas recycles unused cells instead of going blank (' + atl.white + ' blank, ' + atl.recycled + ' recycled)');
    h.assert(atl.kept === atl.live && atl.live > 0, 'cells of live landmarks are never recycled (' + atl.kept + '/' + atl.live + ')');
    h.assert(atl.cells <= atl.cap + 30 && atl.same, 'the cell map stays bounded and a cached text is reused (' + atl.cells + ' cells)');
  }

  // ---- sign atlas uploads: > 32 new cells in one frame are queued, mipmaps at most once a frame --------
  const bat = await h.evalG((G) => {
    const A = G.landmarks.atlas;
    if (!A) return { missing: true };
    G.debug.advance(0.05); // the texture is live on the GPU
    const u0 = Object.assign({}, A.uploads);
    const tag = 'b' + G.time.frame + ' ';
    for (let i = 0; i < 80; i++) A.sign(tag + i, 'shop');
    // several flushes in one frame (chunk builds flush as they go)
    A.flush();
    A.flush();
    A.flush();
    const u1 = Object.assign({}, A.uploads);
    for (let k = 0; k < 6 && A.uploads.queued > 0; k++) G.debug.advance(1 / 30);
    const u2 = Object.assign({}, A.uploads);
    return { u0, u1, u2 };
  });
  h.log('atlas uploads: ' + JSON.stringify(bat));
  if (!bat.missing) {
    const { u0, u1, u2 } = bat;
    h.assert(u1.full === u0.full && u1.cells - u0.cells <= 32 && u1.queued >= 80 - 32, '80 new cells in one frame: ≤ 32 sub-uploads, the rest queued, no full upload (' + (u1.cells - u0.cells) + ' up, ' + u1.queued + ' queued, full ' + u0.full + '→' + u1.full + ')');
    h.assert(u2.queued === 0 && u2.full === u0.full && u2.cells - u0.cells >= 80, 'the queue drains over the next frames by sub-uploads (' + (u2.cells - u0.cells) + ' cells, ' + u2.queued + ' left)');
    h.assert(u2.mipsMaxFrame <= 1 && u2.mips > u0.mips, 'mipmaps regenerated at most once per frame (max ' + u2.mipsMaxFrame + ', ' + (u2.mips - u0.mips) + ' generations)');
  }

  // ---- memory plateau over a round trip --------------------------------------------------------------
  const mem = await h.evalG((G) => {
    const spots = ['hospital', 'casino', 'convenience_store', 'fire_station'].map((t) => G.world.poisOfType(t).slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0]).filter(Boolean);
    const rows = [];
    for (let r = 0; r < 2; r++) {
      for (const poi of spots) {
        G.debug.teleport(poi.x, poi.z);
        G.debug.settle(30000);
        G.debug.advance(0.5, { render: true });
        const st = G.landmarks.stats();
        const ds = G.debug.stats();
        rows.push({ active: st.active, meshes: ds.geometries, col: st.colliders, interiors: G.interiors.list.length, dyn: st.dyn, veh: st.liveVehicles, heap: ds.heapMB });
      }
    }
    return rows;
  });
  const half = mem.length / 2;
  const a = mem[half - 1];
  const b = mem[mem.length - 1];
  h.log('memory: ' + JSON.stringify(mem));
  h.assert(b.active <= a.active * 1.25 + 4 && b.interiors <= a.interiors * 1.25 + 4, 'landmark items / interiors plateau over a round trip (' + a.active + '→' + b.active + ', ' + a.interiors + '→' + b.interiors + ')');
  h.assert(b.meshes <= a.meshes * 1.3 + 40, 'scene geometries plateau (' + a.meshes + '→' + b.meshes + ')');
  h.assert(b.col < 2500 && b.dyn < 400, 'collider / dynamic counts bounded (' + b.col + ', ' + b.dyn + ')');

  const errs = await h.errors();
  h.assert(errs.length === 0, 'no runtime errors (' + errs.map((e) => e.msg).slice(0, 3).join('; ') + ')');
}
