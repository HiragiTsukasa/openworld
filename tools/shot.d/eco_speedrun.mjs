// Economy speedrun bot: plays ムゲン便 gig jobs back to back for ECO_MIN simulated minutes (default
// 30), buys the first car as soon as it can and the first house when affordable, and prints the
// money curve plus the balance table (vehicle / property prices, ETAs). Travel is simulated:
// the bot teleports and charges itself the time a player would need (route / 12 m/s + overheads),
// so no wall-clock driving is needed.
//
//   node tools/shot.mjs --out /tmp/x.png --script tools/shot.d/eco_speedrun.mjs
//   ECO_MIN=60 node tools/shot.mjs ...

export default async (page, h) => {
  const minutes = Number(process.env.ECO_MIN || 30);
  const res = await h.evalG((G, simMin) => {
    const E = G.economy;
    const J = E.jobs;
    const P = E.properties;
    const p = G.player;
    G.debug.resetState();
    G.vehicles.clear();
    if (G.traffic && G.traffic.setAmbient) G.traffic.setAmbient(false);
    G.police.clear();
    E.set(E.startMoney, 'test');
    const sp = G.world.spawnPoint;
    p.teleport(sp.x, NaN, sp.z, 0);
    const SPEED = 12; // m/s average city driving (stolen car / own car)
    const PICKUP_OVERHEAD = 15; // s: park, walk in, hand-over
    const DROP_OVERHEAD = 10;
    const vv = (id) => G.shops.vehicles.price(id);
    const safes = P.list.filter((x) => x.kind === 'safehouse' && !x.owned).map((x) => x.price).sort((a, b) => a - b);
    const q = (f) => safes[Math.min(safes.length - 1, Math.floor(f * safes.length))];
    const table = {
      vehicles: Object.fromEntries(['bicycle', 'scooter', 'kei_car', 'compact', 'sedan', 'sports', 'muscle', 'limo', 'supercar', 'speedboat', 'prop_plane', 'helicopter', 'yacht', 'jet'].map((id) => [id, vv(id)])),
      safehouses: { n: safes.length, min: safes[0], p25: q(0.25), median: q(0.5), p75: q(0.75), max: safes[safes.length - 1] },
      businesses: P.list.filter((x) => x.kind === 'business').map((b) => ({ id: b.id, price: b.price, perHour: b.perHour, payback_h: Math.round(b.price / b.perHour) })),
    };
    const carPrice = vv('kei_car');
    const housePrice = safes[0];
    let sim = 0;
    let jobs = 0;
    let carAt = null;
    let houseAt = null;
    const curve = [];
    let nextMark = 0;
    let guard = 0;
    while (sim < simMin * 60 && guard++ < 400) {
      const offers = J.offers({ refresh: true });
      if (!offers.length) {
        // nothing near: hop back to the spawn area
        p.teleport(sp.x, NaN, sp.z, 0);
        sim += 30;
        continue;
      }
      // best yen per second, counting the trip to the pickup
      let best = null;
      let bestRate = -1;
      for (const o of offers) {
        const toPick = Math.hypot(o.a.x - p.pos.x, o.a.z - p.pos.z) * 1.3;
        const t = toPick / SPEED + PICKUP_OVERHEAD + o.meters / SPEED + DROP_OVERHEAD;
        const rate = o.quote / t;
        if (rate > bestRate) {
          bestRate = rate;
          best = { o, t, drive: o.meters / SPEED };
        }
      }
      if (!J.accept(best.o)) break;
      p.teleport(best.o.a.x, NaN, best.o.a.z, 0);
      J.pickup();
      J.simElapsed = best.drive + DROP_OVERHEAD;
      p.teleport(best.o.b.x, NaN, best.o.b.z, 0);
      J.dropoff();
      G.vehicles.clear();
      sim += best.t;
      jobs++;
      // business income for the simulated time (1 game hour = 60 s)
      P.accrue(best.t / 60);
      P.collectAll({ remote: false });
      if (!carAt && E.money >= carPrice + 20000) {
        if (G.shops.vehicles.buy('kei_car', {})) carAt = sim;
        G.vehicles.clear();
      }
      if (!houseAt && E.money >= housePrice + 50000) {
        const cheapest = P.list.filter((x) => x.kind === 'safehouse' && !x.owned).sort((a, b) => a.price - b.price)[0];
        if (cheapest && P.buy(cheapest.id).ok) houseAt = sim;
      }
      while (sim >= nextMark) {
        curve.push({ min: Math.round(nextMark / 60), money: E.money, jobs, rank: J.rank().name });
        nextMark += 120;
      }
    }
    const earned = J.earned;
    const perMin = Math.round(earned / (sim / 60));
    const eta = (yen) => Math.round(yen / perMin);
    return {
      table,
      run: { simMin: Math.round(sim / 60), jobs, earned, perMin, money: E.money, rank: J.rank(), carAtMin: carAt ? +(carAt / 60).toFixed(1) : null, houseAtMin: houseAt ? +(houseAt / 60).toFixed(1) : null },
      eta_min_at_current_rate: { kei_car: eta(carPrice), cheapest_house: eta(housePrice), median_house: eta(table.safehouses.median), supercar: eta(table.vehicles.supercar), helicopter: eta(table.vehicles.helicopter), jet: eta(table.vehicles.jet) },
      curve,
      errors: G.debug.errors.length,
    };
  }, minutes);
  h.log('BALANCE TABLE ' + JSON.stringify(res.table));
  h.log('RUN ' + JSON.stringify(res.run));
  h.log('ETA ' + JSON.stringify(res.eta_min_at_current_rate));
  for (const c of res.curve) h.log('  t=' + String(c.min).padStart(3) + ' min  ¥' + c.money.toLocaleString('en-US').padStart(12) + '  jobs ' + c.jobs + '  ' + c.rank);
  h.log('errors ' + res.errors);
};
