// Props scenario (G.props): API, placement validity on the real island (never on carriageways or
// inside buildings), traffic lights showing G.roads.signalState, a car ploughing through an
// anchored street light (fixed → dynamic breakaway, prop:break + vandalism), hydrant jet,
// explosive barrel chain, vending purchase, persistence across a chunk reload, bounded bodies /
// entities and no collider leaks after a round trip.

export const timeout = 420;

export default async (page, h) => {
  // ---- downtown street ---------------------------------------------------------------------------
  const start = await h.evalG((G) => {
    G.debug.setTime(12);
    const s = G.debug.findDriveSpot(0, 0, { length: 50, types: ['street', 'arterial'], maxR: 900 });
    if (!s) return null;
    G.player.teleport(s.x, NaN, s.z, s.yaw);
    G.debug.settle(30000);
    G.debug.advance(1, { render: false });
    G.debug.settle(30000);
    return { s, stats: G.props.stats() };
  });
  h.assert(start && start.s, 'found a downtown street');
  h.log('stats ' + JSON.stringify(start.stats));

  const api = await h.evalG((G) => {
    const P = G.props;
    const need = ['spawn', 'nearest', 'breakAll', 'query', 'inspect', 'stats'];
    const kinds = ['street_light', 'traffic_light', 'road_sign', 'utility_pole', 'vending_machine', 'post_box', 'bench', 'trash_bin',
      'garbage_bags', 'hydrant', 'bollard', 'traffic_cone', 'barrier', 'construction_fence', 'bus_shelter', 'phone_booth', 'bicycle',
      'bicycle_rack', 'planter', 'parking_meter', 'a_board', 'newspaper_stand', 'crate', 'pallet', 'barrel', 'explosive_barrel',
      'gas_canister', 'container', 'dumpster', 'ac_unit', 'picnic_table', 'swing', 'slide', 'fountain', 'beach_umbrella', 'sunbed',
      'beach_ball', 'buoy', 'hay_bale', 'scarecrow', 'stone_lantern', 'small_torii', 'billboard', 'flag', 'nobori', 'fence', 'atm'];
    return {
      missing: need.filter((k) => typeof P[k] !== 'function'),
      kinds: kinds.filter((k) => !P.kinds.includes(k)),
    };
  });
  h.assert(api.missing.length === 0, 'G.props API complete (missing ' + api.missing.join(',') + ')');
  h.assert(api.kinds.length === 0, 'catalogue has every kind (missing ' + api.kinds.join(',') + ')');
  h.assert(start.stats.records > 200 && start.stats.chunks0 > 0, 'downtown has street furniture (' + start.stats.records + ')');

  // ---- placement validity ------------------------------------------------------------------------
  const place = await h.evalG((G) => {
    const p = G.player.pos;
    const list = G.props.inspect(p, 300);
    const WATER = { buoy: 1 };
    let road = 0, inBld = 0, water = 0, n = 0;
    const bad = [];
    const kinds = new Set();
    for (const r of list) {
      if (r.free || r.state !== 0) continue;
      n++;
      kinds.add(r.kind);
      if (G.roads.isOnRoad(r.x, r.z)) {
        road++;
        if (bad.length < 6) bad.push(r.kind + '@' + r.x.toFixed(1) + ',' + r.z.toFixed(1));
      }
      if (G.buildings && G.buildings.at && G.buildings.at(r.x, r.z)) inBld++;
      if (!WATER[r.kind] && G.world.isWater(r.x, r.z)) water++;
    }
    return { n, road, inBld, water, bad, kinds: kinds.size };
  });
  h.log('placement ' + JSON.stringify(place));
  h.assert(place.n > 200 && place.kinds >= 10, 'varied furniture around downtown');
  h.assert(place.road === 0, 'no prop on a carriageway (' + place.bad.join(' ') + ')');
  h.assert(place.inBld === 0, 'no prop inside a building footprint');
  h.assert(place.water === 0, 'no land prop in water');

  // ---- traffic lights follow the road signals ----------------------------------------------------
  const sig = await h.evalG((G) => {
    G.debug.advance(0.6, { render: false });
    G.props.refreshSignals();
    const list = G.props.inspect(G.player.pos, 300, 'traffic_light');
    const code = { green: 1, yellow: 2, red: 3 };
    let ok = 0, wrong = 0, n = 0;
    for (const r of list) {
      if (r.state !== 0 || !r.signal || r.sig < 0) continue;
      n++;
      const s = G.roads.signalState(r.signal.node, r.signal.seg);
      if ((r.sig >> 2) === (code[s] || 0)) ok++;
      else wrong++;
    }
    return { n, ok, wrong, total: list.length };
  });
  h.log('signals ' + JSON.stringify(sig));
  h.assert(sig.n > 0 && sig.wrong === 0, 'traffic lights show the road signal state');

  // ---- a car ploughs through a street light ------------------------------------------------------
  const crash = await h.evalG((G) => {
    const p = G.player.pos;
    const lights = G.props.inspect(p, 60, 'street_light').filter((r) => r.state === 0 && !r.moved);
    let target = null;
    for (const r of lights) {
      const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
      // clear run-up on the road in front of the light
      let clear = true;
      for (let d = 3; d <= 14; d += 1.5) if (!G.roads.isOnRoad(r.x + fx * d, r.z + fz * d)) clear = false;
      if (clear) {
        target = r;
        break;
      }
    }
    if (!target) return { none: true, lights: lights.length };
    const events = { brk: 0, vand: 0 };
    const offB = G.events.on('prop:break', (e) => { if (e && e.kind) events.brk++; });
    const offS = G.events.on('stimulus', (e) => { if (e && e.kind === 'vandalism') events.vand++; });
    const fx = Math.sin(target.yaw), fz = Math.cos(target.yaw);
    const yaw = target.yaw + Math.PI;
    const car = G.vehicles.spawn('sedan', { pos: { x: target.x + fx * 13, z: target.z + fz * 13 }, yaw });
    G.debug.advance(0.3, { render: false });
    car.body.setLinvel({ x: -fx * 15, y: 0, z: -fz * 15 }, true);
    // speed until the bumper is ~1 m past the light (more props or a building may stand behind it)
    let minSpeed = 99;
    const sx = car.pos.x, sz = car.pos.z;
    for (let i = 0; i < 90; i++) {
      G.debug.advance(1 / 60, { render: false });
      const v = car.body.linvel();
      minSpeed = Math.min(minSpeed, Math.hypot(v.x, v.z));
      if (Math.hypot(car.pos.x - sx, car.pos.z - sz) > 12) break;
    }
    G.debug.advance(0.5, { render: false });
    const after = G.props.inspect({ x: target.x, y: target.y, z: target.z }, 30, 'street_light').find((r) => r.key === target.key);
    offB();
    offS();
    const st = G.props.stats();
    G.vehicles.despawn(car);
    return { key: target.key, pos: { x: target.x, y: target.y, z: target.z }, state: after ? after.state : -1, moved: after ? after.moved : null, dark: after ? after.dark : null, events, minSpeed: +minSpeed.toFixed(1), st };
  });
  h.log('crash ' + JSON.stringify(crash));
  h.assert(!crash.none, 'a street light with a clear run-up');
  h.assert(crash.state === 1 && crash.moved && crash.dark, 'the hit street light broke away, dynamic and dark');
  h.assert(crash.events.brk >= 1 && crash.events.vand >= 1, 'prop:break and vandalism stimulus emitted');
  h.assert(crash.minSpeed > 5, 'the car ploughs through instead of stopping dead');
  h.assert(crash.st.awake <= 60, 'awake prop bodies bounded');

  // ---- hydrant jet ------------------------------------------------------------------------------
  const hyd = await h.evalG((G) => {
    const e = G.props.nearest(G.player.pos, 250, 'hydrant');
    if (!e) return { none: true };
    G.destruction.break(e, { type: 'collision', point: e.pos.clone() });
    G.debug.advance(1, { render: false });
    const st = G.props.stats();
    return { jets: st.jets, broken: !!e.broken };
  });
  h.log('hydrant ' + JSON.stringify(hyd));
  h.assert(!hyd.none && hyd.jets >= 1 && hyd.broken, 'a broken hydrant shoots a water jet');

  // ---- explosive barrel chain --------------------------------------------------------------------
  const boom = await h.evalG((G) => {
    const p = G.player.pos;
    const spot = G.debug.findClearSpot(p.x + 6, p.z + 6, { radius: 3, maxR: 60 }) || { x: p.x + 6, y: p.y, z: p.z + 6 };
    const bs = [];
    for (let i = 0; i < 3; i++) bs.push(G.props.spawn('explosive_barrel', { x: spot.x + i * 1.6, y: NaN, z: spot.z }, 0));
    let ex = 0;
    const off = G.events.on('explosion', () => ex++);
    G.debug.advance(0.3, { render: false });
    G.combat.dealDamage(bs[0], 200, { type: 'bullet', point: bs[0].pos.clone() });
    G.debug.advance(2.5, { render: false });
    off();
    return { spawned: bs.filter(Boolean).length, ex, alive: bs.filter((b) => b && b.alive).length };
  });
  h.log('barrels ' + JSON.stringify(boom));
  h.assert(boom.spawned === 3 && boom.ex >= 3 && boom.alive === 0, 'explosive barrels chain-react');

  // ---- vending machine purchase ------------------------------------------------------------------
  const vend = await h.evalG((G) => {
    G.player.teleport(G.player.pos.x, NaN, G.player.pos.z, 0);
    const e = G.props.nearest(G.player.pos, 280, 'vending_machine');
    if (!e) return { none: true };
    G.economy.add(1000, 'test');
    const m0 = G.economy.money;
    const free0 = G.props.stats().free;
    const acts = e.getInteractions(G.player) || [];
    const buy = acts.find((a) => a.id === 'buy');
    if (buy) buy.action(G.player);
    return { acts: acts.map((a) => a.id), spent: m0 - G.economy.money, free: G.props.stats().free - free0 };
  });
  h.log('vending ' + JSON.stringify(vend));
  h.assert(!vend.none && vend.spent > 0 && vend.free >= 1, 'buying from a vending machine costs yen and drops a can');

  // ---- persistence across a chunk reload + no leaks ----------------------------------------------
  const trip = await h.evalG((G, crash) => {
    const before = { colliders: G.physics.stats().colliders, ents: G.props.stats().entities };
    const home = { x: G.player.pos.x, z: G.player.pos.z };
    G.debug.teleport(home.x + 2600, home.z + 2600);
    G.debug.settle(30000);
    G.debug.advance(1, { render: false });
    const away = G.props.stats();
    G.debug.teleport(home.x, home.z);
    G.debug.settle(30000);
    G.debug.advance(1.5, { render: false });
    G.debug.settle(30000);
    const back = G.props.inspect(crash.pos, 40, 'street_light').find((r) => r.key === crash.key);
    const st = G.props.stats();
    return { away, back: back ? { state: back.state, moved: back.moved, dark: back.dark } : null, st, colliders: G.physics.stats().colliders, before };
  }, crash);
  h.log('trip ' + JSON.stringify({ back: trip.back, colliders: trip.colliders, before: trip.before, st: trip.st }));
  h.assert(trip.back && trip.back.moved && trip.back.dark, 'a broken street light is still broken after the chunk reloads');
  h.assert(trip.st.entities <= 400 && trip.st.bodies <= 160, 'prop entities / bodies bounded (' + trip.st.entities + '/' + trip.st.bodies + ')');
  h.assert(trip.colliders < trip.before.colliders * 1.25 + 200, 'no collider leak after a round trip');
};
