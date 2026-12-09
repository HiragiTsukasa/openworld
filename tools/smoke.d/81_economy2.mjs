// Economy stage 2 scenario: balance invariants (price ladder, job pay scale), ムゲン便 jobs end to
// end (accept → pickup → drop-off → pay, rank, refusals), money overflow / NaN safety, fair death
// and arrest penalties, bounded robberies (diminishing returns, island-wide bank cooldown), casino
// house limit, stock position cap + short-term fee, shops refusing wanted / driving players,
// panel re-entrancy, receipts, courier delivery + owned-vehicle keyless lock / return to garage,
// insurance, map blips, open / closed stand signs, clerk visits, time skip, save migration safety.

export const timeout = 600;

export default async (page, h) => {
  const setup = await h.evalG((G) => {
    G.debug.resetState();
    G.vehicles.clear();
    if (G.traffic && G.traffic.setAmbient) G.traffic.setAmbient(false);
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    G.police.clear();
    const sp = G.world.spawnPoint;
    G.debug.teleport(sp.x, sp.z);
    p.teleport(sp.x, NaN, sp.z, sp.yaw || 0);
    G.debug.setTime(14);
    G.economy.set(5000, 'test');
    window.__eco2 = { receipts: 0, jobDone: 0 };
    G.events.on('economy:receipt', () => window.__eco2.receipts++);
    G.events.on('job:complete', () => window.__eco2.jobDone++);
    return { ok: true };
  });
  h.assert(setup.ok, 'setup');

  // ---- balance invariants -----------------------------------------------------------------------
  const bal = await h.evalG((G) => {
    const V = G.shops.vehicles;
    const P = G.economy.properties;
    const J = G.economy.jobs;
    const safes = P.list.filter((x) => x.kind === 'safehouse' && x.id !== P.homeId()).map((x) => x.price).sort((a, b) => a - b);
    return {
      kei: V.price('kei_car'), sports: V.price('sports'), supercar: V.price('supercar'), heli: V.price('helicopter'), jet: V.price('jet'),
      safeMin: safes[0], safeMax: safes[safes.length - 1], safeMed: safes[Math.floor(safes.length / 2)],
      perMin: J.rewardFor(1, { rank: false }), heist: J.rewardFor(5, { risk: 2, rank: false }), q1k: J.quote('parcel', 1000),
    };
  });
  h.log('balance ' + JSON.stringify(bal));
  h.assert(bal.kei >= 300000 && bal.kei <= 450000, 'cheap car ≈ 20 min of jobs (' + bal.kei + ')');
  h.assert(bal.safeMin >= 900000 && bal.safeMin <= 1600000, 'cheapest house ≈ 1 h of jobs (' + bal.safeMin + ')');
  h.assert(bal.safeMax >= 15000000 && bal.supercar >= 4000000 && bal.heli >= 8000000 && bal.jet >= 50000000, 'top items are long-term goals');
  h.assert(bal.perMin === 18000 && bal.heist === 270000, 'shared pay scale rewardFor');
  h.assert(bal.q1k >= 20000 && bal.q1k <= 35000, 'a 1 km delivery quotes ¥20–35k (' + bal.q1k + ')');

  // ---- jobs end to end -----------------------------------------------------------------------------
  const job = await h.evalG((G) => {
    const E = G.economy;
    const J = E.jobs;
    const offers = J.offers({ refresh: true });
    const o = offers.find((x) => !x.vehicle) || offers[0];
    if (!o) return { offers: 0 };
    const m0 = E.money;
    const acc = J.accept(o);
    const twice = J.accept(offers.find((x) => x !== o) || o) === false;
    const stage1 = J.active && J.active.stage;
    // arrive at the pickup for real (update loop detects it)
    G.player.teleport(o.a.x, NaN, o.a.z, 0);
    G.debug.advance(0.6, { render: false });
    const stage2 = J.active && J.active.stage;
    J.simElapsed = 10; // fast → early bonus
    G.player.teleport(o.b.x, NaN, o.b.z, 0);
    G.debug.advance(0.6, { render: false });
    const paid = E.money - m0;
    // rank up after 5 jobs
    for (let i = 0; i < 4; i++) {
      const x = J.offers({ refresh: true }).find((y) => !y.vehicle);
      if (!x || !J.accept(x)) break;
      J.pickup();
      J.dropoff();
    }
    // refused while wanted
    G.police.setLevel(2);
    const x2 = J.offers({ refresh: true })[0];
    const wantedRefused = x2 ? J.accept(x2) === false : true;
    G.police.clear();
    // cancel
    const x3 = J.offers({ refresh: true })[0];
    const accepted3 = x3 ? J.accept(x3) : false;
    J.cancel();
    return { offers: offers.length, acc, twice, stage1, stage2, paid, quote: o.quote, done: J.done, rank: J.rank().name, wantedRefused, cancelled: accepted3 && !J.active, events: window.__eco2.jobDone };
  });
  h.log('jobs ' + JSON.stringify(job));
  h.assert(job.offers > 0 && job.acc && job.twice, 'job offers near spawn, one job at a time');
  h.assert(job.stage1 === 'pickup' && job.stage2 === 'deliver', 'arriving at the pickup starts the delivery');
  h.assert(job.paid >= job.quote && job.paid <= job.quote * 1.5, 'drop-off pays the quote + early bonus (' + job.paid + ' / ' + job.quote + ')');
  h.assert(job.done === 5 && job.rank === 'レギュラー' && job.events === 5, 'rank up after 5 jobs');
  h.assert(job.wantedRefused && job.cancelled, 'jobs refused while wanted, cancel works');

  // ---- wallet safety, penalties ------------------------------------------------------------------------
  const wal = await h.evalG((G) => {
    const E = G.economy;
    const o = {};
    E.set(E.MONEY_MAX - 10, 'test');
    E.add(1e15, 'test');
    o.capped = E.money === E.MONEY_MAX;
    E.add(NaN, 'test');
    E.add(Infinity, 'test');
    o.nan = E.money === E.MONEY_MAX;
    o.spendBad = E.spend(-5) === false && E.spend(NaN) === false;
    E.bank = E.MONEY_MAX - 100;
    o.depositCapped = E.deposit(1000) && E.bank === E.MONEY_MAX;
    E.bank = 0;
    E.set(0, 'test');
    o.penZero = E.penaltyFor('hospital') === 0;
    E.set(100000000, 'test');
    o.hospMax = E.penaltyFor('hospital');
    o.arrestMax = E.penaltyFor('arrest', 3);
    E.set(20000, 'test');
    o.hospSmall = E.penaltyFor('hospital');
    o.charged = E.chargePenalty('arrest', 1);
    o.after = E.money;
    // the respawn flow's own uncapped 10 % / 8 % share is refunded down to the fair fee
    G.police.clear();
    // (counted from the refund events: achievement rewards may land inside the same emit)
    let refunded = 0;
    const onMoney = (e) => {
      if (e.reason === 'refund') refunded += e.delta;
    };
    G.events.on('money:change', onMoney);
    E.set(10000000, 'test');
    E.spend(1000000, 'hospital');
    o.hospRefund = refunded;
    refunded = 0;
    E.set(10000000, 'test');
    E.spend(800000, 'fine');
    o.fineRefund = refunded;
    G.events.off('money:change', onMoney);
    E.set(5000, 'test');
    E.spend(500, 'hospital');
    o.smallNoRefund = E.money;
    return o;
  });
  h.log('wallet ' + JSON.stringify(wal));
  h.assert(wal.capped && wal.nan && wal.spendBad && wal.depositCapped, 'money overflow / NaN / bad spends are safe');
  h.assert(wal.penZero && wal.hospMax === 120000 && wal.arrestMax === 200000 && wal.hospSmall === 1200, 'penalties are capped and fair');
  h.assert(wal.charged > 0 && wal.after === 20000 - wal.charged, 'chargePenalty takes the fine');
  h.assert(wal.hospRefund === 1000000 - 120000 && wal.fineRefund === 800000 - 200000 && wal.smallNoRefund === 4500, 'respawn-flow fees are capped by refund');

  // ---- robbery / casino / stock bounds -------------------------------------------------------------------
  const bounds = await h.evalG((G) => {
    const S = G.shops;
    const E = G.economy;
    const o = {};
    const pois = (t) => G.world.pois.filter((p) => p.type === t);
    const fake = (poi) => ({ pos: { x: poi.x, y: poi.y || 0, z: poi.z }, workplace: poi, alive: true, isClerk: true, setBehavior() {} });
    const k = pois('convenience_store');
    const totals = [];
    for (let i = 0; i < Math.min(4, k.length); i++) {
      S.startRobbery(fake(k[i]), { scripted: true });
      totals.push(S.robbery ? S.robbery.total : 0);
      S.stopRobbery();
    }
    o.konbini = totals;
    const b = pois('bank');
    S.startRobbery(fake(b[0]), { scripted: true });
    o.bank1 = S.robbery ? S.robbery.total : 0;
    S.stopRobbery();
    o.bank2Refused = b.length > 1 ? S.startRobbery(fake(b[1]), { scripted: true }) === false : true;
    S.stopRobbery();
    G.ui.objective(null);
    // casino house limit: a forced straight win of ¥100k × 36 breaks the bank for the day
    E.set(1000000, 'test');
    const R = S.games.roulette;
    R.spin(100000, { type: 'num', n: 7 }, { instant: true, result: 7 });
    o.house = S.games.house.net;
    o.capRefused = R.spin(1000, { type: 'red' }, { instant: true, result: 1 }) == null;
    // stocks: per-ticker cap + short-term fee
    const St = E.stocks;
    E.set(200000000, 'test');
    const t = St.list[0];
    o.capStock = St.buy(t.id, Math.ceil(40000000 / t.price)).ok === false;
    const n = Math.floor(1000000 / t.price);
    const buy = St.buy(t.id, n);
    const sell = St.sell(t.id, n);
    o.shortFee = buy.ok && sell.ok && sell.proceeds <= t.price * n * 0.976;
    return o;
  });
  h.log('bounds ' + JSON.stringify(bounds));
  h.assert(bounds.konbini.length >= 2 && bounds.konbini[bounds.konbini.length - 1] < bounds.konbini[0], 'repeated hold-ups pay less (diminishing returns)');
  h.assert(bounds.konbini[0] <= 30000 && bounds.bank1 > 50000 && bounds.bank1 <= 400000, 'hold-up hauls bounded');
  h.assert(bounds.bank2Refused, 'island-wide bank cooldown');
  h.assert(bounds.house >= 3000000 && bounds.capRefused, 'casino daily house limit');
  h.assert(bounds.capStock && bounds.shortFee, 'stock position cap and short-term fee');

  // ---- shops: wanted / vehicle refusal, re-entrancy, receipts ----------------------------------------------
  const shop = await h.evalG((G) => {
    const S = G.shops;
    const E = G.economy;
    const o = {};
    G.debug.setTime(14);
    E.set(100000, 'test');
    const rest = G.world.pois.find((p) => p.type === 'restaurant');
    const gas = G.world.pois.find((p) => p.type === 'gas_station');
    const kon = G.world.pois.find((p) => p.type === 'convenience_store');
    G.police.setLevel(1);
    o.wanted1 = S.open(rest) === false && !G.ui.panelOpen;
    G.police.setLevel(2);
    o.wanted2 = S.open(kon) === false && S._refuseT.has(kon.id);
    G.police.clear();
    o.served = S.open(rest) === true && !!G.ui.panelOpen;
    // re-entrancy: a second shop replaces the first; current follows the newest
    o.second = S.open(kon) === true && S.current === S.get('convenience_store');
    G.ui.closePanel();
    G.debug.advance(0.1, { render: false });
    o.cleared = S.current === null;
    // in a vehicle: walk-in shops refuse, the gas station serves
    const v = G.vehicles.spawn('compact', { pos: { x: G.player.pos.x + 4, y: NaN, z: G.player.pos.z } });
    G.player.enterVehicle(v, 0, { instant: true });
    o.inCar = S.open(rest) === false;
    o.gasOk = S.open(gas) === true;
    G.ui.closePanel();
    G.player.exitVehicle({ instant: true });
    G.vehicles.despawn(v);
    // receipt on purchase
    const r0 = window.__eco2.receipts;
    const item = S.CATALOG.convenience_store.tabs[0].items[0];
    S.buy('convenience_store', item.id, { poi: kon });
    o.receipt = window.__eco2.receipts === r0 + 1;
    // closed hours
    G.debug.setTime(4);
    o.closed = S.open(rest) === false;
    G.debug.setTime(14);
    return o;
  });
  h.log('shops ' + JSON.stringify(shop));
  for (const k of ['wanted1', 'wanted2', 'served', 'second', 'cleared', 'inCar', 'gasOk', 'receipt', 'closed']) h.assert(shop[k] === true, 'shops edge case: ' + k);

  // ---- courier delivery, owned vehicle lock / return, insurance, blips -------------------------------------
  const own = await h.evalG((G) => {
    const E = G.economy;
    const P = E.properties;
    const p = G.player;
    const o = {};
    E.set(2000000, 'test');
    const sp = G.world.spawnPoint;
    p.teleport(sp.x, NaN, sp.z, 0);
    P.courier = true;
    o.bought = G.shops.vehicles.buy('kei_car', {});
    const d = P.delivery;
    o.drive = !!d && d.phase === 'drive' && d.courier;
    o.aiGoto = !!(d && d.vehicle && d.vehicle.ai && d.vehicle.ai.mode === 'goto');
    G.debug.advance(1, { render: false });
    o.done = P.completeDelivery();
    const v = P.delivery && P.delivery.vehicle;
    o.ready = !!v && P.delivery.phase === 'ready' && !v.ai;
    o.near = v ? Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z) < 70 : false;
    const rec = P.recordOf(v);
    o.rec = !!rec && rec.state === 'out' && !!rec.plate && v.plate === rec.plate;
    // keyless lock: walk away → locked + alarm armed; come back → unlocked
    p.teleport(v.pos.x + 30, NaN, v.pos.z, 0);
    E.world.refresh();
    o.locked = v.locked === true && v.alarm === true;
    o.blip = E.world.blipIds().indexOf('eco_veh_' + rec.uid) >= 0 && E.world.blipIds().indexOf('eco_prop_' + P.homeId()) >= 0;
    p.teleport(v.pos.x + 2.5, NaN, v.pos.z, 0);
    E.world.refresh();
    o.unlocked = v.locked === false;
    // far away → returned to its garage
    p.teleport(v.pos.x + 900, NaN, v.pos.z, 0);
    E.world.refresh();
    o.returned = rec.state === 'stored' && !rec.live;
    p.teleport(sp.x, NaN, sp.z, 0);
    // insurance: a destroyed owned vehicle is reclaimed for a fee
    P.courier = false;
    const v2 = P.deliver(rec.uid, { free: true });
    G.events.emit('vehicle:destroyed', { vehicle: v2, info: {} });
    o.wrecked = rec.state === 'wrecked';
    const fee = P.insuranceFee(rec);
    const m0 = E.money;
    o.insured = P.insure(rec.uid) && rec.state === 'stored' && E.money === m0 - fee;
    P.courier = true;
    G.vehicles.clear();
    return o;
  });
  h.log('owned ' + JSON.stringify(own));
  for (const k of ['bought', 'drive', 'aiGoto', 'done', 'ready', 'near', 'rec', 'locked', 'blip', 'unlocked', 'returned', 'wrecked', 'insured']) h.assert(own[k] === true, 'owned vehicle: ' + k);

  // ---- stand signs, clerk visit, time skip ---------------------------------------------------------------------
  const life = await h.evalG(async (G) => {
    const E = G.economy;
    const o = {};
    const rest = G.world.pois.find((p) => p.type === 'restaurant');
    G.debug.teleport(rest.x, rest.z);
    G.debug.setTime(15);
    E.world.refresh();
    const s1 = E.world.signs.find((s) => s.poi === rest.id);
    G.debug.setTime(3);
    E.world.refresh();
    const s2 = E.world.signs.find((s) => s.poi === rest.id);
    o.signs = !!s1 && s1.open === true && !!s2 && s2.open === false;
    G.debug.setTime(14);
    // first visit of a service type shows its tutorial hint once (hints are off under ?test=1)
    E.world.hints = true;
    const want = E.world.HINTS.restaurant[2];
    const v = E.world.visitShop(rest);
    G.events.emit('shop:purchase', { shop: 'restaurant', item: 'x', price: 1, poi: rest });
    o.visit = !!v && v.bought === true;
    E.world.leaveShop(rest);
    o.left = E.world.visit === null;
    // other modules' cards may be queued ahead of ours: page through them
    o.hint = false;
    for (let i = 0; i < 10 && !o.hint; i++) {
      G.debug.advance(0.05, { render: false });
      const hc = G.ui.currentHint ? G.ui.currentHint() : null;
      if (hc && hc.text === want) o.hint = true;
      else if (G.ui.dismissHint) G.ui.dismissHint();
    }
    o.hintOnce = E.world.visitShop(rest) && !G.ui.hint('eco_svc_restaurant', 'x');
    E.world.leaveShop(rest);
    E.world.hints = false;
    if (G.ui.dismissHint) G.ui.dismissHint();
    // sleeping skips time, rolls the day, pays interest and business income
    const P = E.properties;
    E.set(10000000, 'test');
    const biz = P.list.find((x) => x.kind === 'business');
    P.buy(biz.id);
    E.bank = 1000000;
    const day0 = G.time.day;
    const pend0 = biz.pending;
    let days = 0;
    const off = G.events.on('time:day', () => days++);
    P.sleep(P.homeId(), 12);
    if (typeof off === 'function') off();
    o.skip = G.time.day === day0 + 1 && days === 1 && Math.abs(G.time.hour - 2) < 0.05;
    o.interest = E.bank > 1000000;
    o.income = biz.pending > pend0;
    G.debug.setTime(14);
    return o;
  });
  h.log('life ' + JSON.stringify(life));
  for (const k of ['signs', 'hint', 'visit', 'left', 'hintOnce', 'skip', 'interest', 'income']) h.assert(life[k] === true, 'world presence: ' + k);

  // ---- save migration safety --------------------------------------------------------------------------------------
  const mig = await h.evalG((G) => {
    const snap = G.save.collect();
    const d = JSON.parse(JSON.stringify(snap));
    const e = d.data.economy;
    e.money = 'lots';
    e.bank = -50;
    e.properties.owned.push('safe:does_not_exist', 'biz:nope');
    e.properties.garage.push({ uid: 'vX', id: 'unknown_car', home: 'safe:nowhere', state: 'out' }, null, 7);
    e.stocks = { holdings: { ZZZ: { shares: 5, cost: 1 } }, junk: true };
    e.buffs = 'broken';
    e.jobs = { done: -4, earned: 'x' };
    e.ledger = [null, { delta: 'a' }];
    if (d.data.shops) d.data.shops.style = { owned: ['no_such_item'], look: { hat: 'ghost' } };
    if (d.data.stats) d.data.stats.achievements = ['nonexistent_ach'];
    const before = G.debug.errors.length;
    G.save.apply(d);
    const E = G.economy;
    const ok = G.debug.errors.length === before && E.money >= 0 && E.bank === 0 && E.jobs.done === 0 && !E.properties.isOwned('safe:does_not_exist') && E.properties.garageList().every((r) => r && r.id !== 'unknown_car');
    G.save.apply(snap);
    return { ok, errors: G.debug.errors.slice(before).map((x) => x.msg).slice(0, 3) };
  });
  h.log('migration ' + JSON.stringify(mig));
  h.assert(mig.ok, 'save migration ignores unknown / malformed data');

  // ---- respawn / busted: the economy's fair, capped penalty, one toast, no refund round trip ---------------------
  const pen = await h.evalG((G) => {
    const p = G.player;
    const E = G.economy;
    const o = {};
    const sp = G.world.spawnPoint;
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.3, { render: false });
    const toasts = [];
    let refunds = 0;
    const orig = G.ui.notify;
    G.ui.notify = function (t, opt) {
      if (opt && opt.type === 'money') toasts.push(String(t));
      return orig.apply(this, arguments);
    };
    const off = G.events.on('money:change', (e) => {
      if (e && e.reason === 'refund') refunds++;
    });
    try {
      // death → hospital
      E.set(250000, 'test');
      G.police.clear();
      o.hospWant = E.penaltyFor('hospital', 0);
      p.kill({ type: 'test' });
      for (let i = 0; i < 24 && p.state !== 'foot'; i++) G.debug.advance(0.5, { render: false });
      o.hospPaid = 250000 - E.money;
      o.hospToasts = toasts.length;
      // arrest at wanted 2 → the fine uses the level at the arrest
      E.set(250000, 'test');
      toasts.length = 0;
      G.police.setLevel(2);
      const lvl = G.police.level | 0;
      o.fineWant = E.penaltyFor('arrest', lvl);
      p.arrest();
      for (let i = 0; i < 24 && p.state !== 'foot'; i++) G.debug.advance(0.5, { render: false });
      o.finePaid = 250000 - E.money;
      o.fineToasts = toasts.length;
      o.lvl = lvl;
      o.refunds = refunds;
      // the fallback amounts: chargePenalty matches penaltyFor and never touches the bank
      E.set(500, 'test');
      o.small = E.penaltyFor('hospital', 0);
      o.smallPaid = E.chargePenalty('hospital', 0);
      o.left = E.money;
    } finally {
      G.ui.notify = orig;
      off();
      G.police.clear();
    }
    E.set(E.startMoney, 'test');
    p.health = p.maxHealth;
    return o;
  });
  h.log('penalty ' + JSON.stringify(pen));
  h.assert(pen.hospWant > 0 && pen.hospPaid === pen.hospWant && pen.hospToasts === 1, 'death charges the fair hospital fee once with one toast (' + pen.hospPaid + '/' + pen.hospWant + ', ' + pen.hospToasts + ')');
  h.assert(pen.lvl === 2 && pen.fineWant > 0 && pen.finePaid === pen.fineWant && pen.fineToasts === 1, 'arrest charges the fair fine for the level at the arrest with one toast (' + pen.finePaid + '/' + pen.fineWant + ', ' + pen.fineToasts + ')');
  h.assert(pen.refunds === 0 && pen.smallPaid === pen.small && pen.left === 500 - pen.small, 'no insurance refund round trip; chargePenalty pays penaltyFor');

  // ---- appearance: saved with the player, survives save/load, migrates from the old 'shops' copy -----------------
  const look = await h.evalG((G) => {
    const o = {};
    const ch = G.player.character;
    const snap0 = G.save.collect();
    const a0 = ch.getAppearance();
    const styles = ['spiky', 'bob', 'buzz', 'ponytail', 'slick'].filter((x) => x !== a0.hair.style);
    ch.setAppearance({ hair: { style: styles[0], color: 0xd04060 }, face: { beard: 'none' } });
    const snap = G.save.collect();
    o.saved = !!(snap.data.player && snap.data.player.look && snap.data.player.look.hair && snap.data.player.look.hair.style === styles[0]);
    // change the look, then load: the saved look comes back
    ch.setAppearance({ hair: { style: styles[1], color: 0x101010 } });
    G.save.apply(snap);
    o.restored = ch.getAppearance().hair.style === styles[0] && ch.getAppearance().hair.color === 0xd04060;
    // an old save: no player look, the look only under shops.style → applied (migration)
    const old = JSON.parse(JSON.stringify(snap));
    delete old.data.player.look;
    if (old.data.shops) {
      old.data.shops.style = old.data.shops.style || { owned: [] };
      old.data.shops.style.look = { hair: { style: styles[2], color: 0x2050c0 }, face: { beard: 'none' }, outfit: null };
    }
    G.save.apply(old);
    o.migrated = ch.getAppearance().hair.style === styles[2];
    // ... and the next save carries it in the player save
    const again = G.save.collect();
    o.carried = !!(again.data.player.look && again.data.player.look.hair.style === styles[2]);
    // respawn keeps the look
    G.player.respawn();
    o.respawn = ch.getAppearance().hair.style === styles[2];
    G.save.apply(snap0);
    o.back = ch.getAppearance().hair.style === a0.hair.style;
    return o;
  });
  h.log('look ' + JSON.stringify(look));
  for (const k of ['saved', 'restored', 'migrated', 'carried', 'respawn', 'back']) h.assert(look[k] === true, 'appearance persists: ' + k);

  // ---- shoplifting: grab-and-run reports the lighter 'shoplifting' crime, never 'robbery' -----------------------
  const lift = await h.evalG((G) => {
    const o = {};
    const p = G.player;
    G.police.clear();
    const poi = { id: 'test_lift_konbini', type: 'convenience_store', name: 'テスト店', x: p.pos.x + 2, y: p.pos.y, z: p.pos.z };
    const npc = G.npcs.spawn({ pos: { x: p.pos.x + 3, y: NaN, z: p.pos.z }, preset: 'clerk', behavior: 'idle', persistent: true });
    npc.isClerk = true;
    npc.workplace = poi;
    G.debug.advance(0.3, { render: false });
    o.clerkNear = Math.round(Math.hypot(npc.pos.x - poi.x, npc.pos.z - poi.z));
    const types = [];
    const off = G.events.on('crime', (e) => types.push(e.type));
    const rnd = Math.random;
    Math.random = () => 0.999;
    let res;
    try {
      res = G.shops.steal('convenience_store', 'onigiri', poi);
    } finally {
      Math.random = rnd;
      off();
    }
    o.caught = res === false;
    o.types = types;
    o.level = G.police.level;
    if (G.ui.panelOpen) G.ui.closePanel();
    G.police.clear();
    G.npcs.despawn(npc);
    return o;
  });
  h.log('shoplift ' + JSON.stringify(lift));
  h.assert(lift.caught && lift.types.includes('shoplifting') && !lift.types.includes('robbery'), 'caught shoplifting reports shoplifting, not robbery (' + lift.types.join(',') + ')');
  h.assert(lift.level <= 1, 'shoplifting is a light crime (wanted ' + lift.level + ')');

  // ---- property grant: missions hand over a property without a credit-and-buy round trip ------------------------
  const grant = await h.evalG((G) => {
    const o = {};
    const E = G.economy;
    const P = E.properties;
    const all = P.list || [];
    const free = all.find((x) => x && !P.isOwned(x.id));
    if (!free) return { skip: true };
    E.set(12345, 'test');
    const ev = [];
    let spent = 0;
    const off = G.events.on('property:grant', (e) => ev.push(e && e.prop ? e.prop.id || e.prop : null));
    const off2 = G.events.on('money:change', (e) => {
      if (e && e.delta < 0) spent -= e.delta;
    });
    const r = P.grant(free.id, { source: 'mission', quiet: true });
    off();
    off2();
    o.ok = r && r.ok === true;
    o.owned = P.isOwned(free.id);
    o.money = spent === 0 && E.money >= 12345;
    o.event = ev.length === 1;
    o.again = P.grant(free.id, { quiet: true }).ok === false;
    o.bad = P.grant('safe:does_not_exist', { quiet: true }).ok === false;
    free.owned = false;
    if (P._countOwned) P._countOwned();
    E.set(E.startMoney, 'test');
    return o;
  });
  h.log('grant ' + JSON.stringify(grant));
  if (!grant.skip) for (const k of ['ok', 'owned', 'money', 'event', 'again', 'bad']) h.assert(grant[k] === true, 'property grant: ' + k);
};
