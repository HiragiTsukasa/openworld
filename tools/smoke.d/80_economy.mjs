// Economy scenario (G.economy / G.shops / G.stats): buying and selling in every shop type changes
// money / inventory / vehicles / outfit, nothing can be overspent, every shop screen opens, a
// hold-up reports crimes and pays out, a bought safehouse + garage round-trips through a
// simulated reload, business income accrues, stock prices move and trades add up, stats and
// achievements update, and the whole economy state survives a save / load round-trip.

export const timeout = 600;

export default async (page, h) => {
  // ---- clean start ---------------------------------------------------------------------------------
  const base = await h.evalG((G) => {
    G.debug.resetState();
    G.vehicles.clear();
    if (G.npcs && G.npcs.clear) G.npcs.clear();
    if (G.traffic && G.traffic.setAmbient) G.traffic.setAmbient(false);
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    const sp = G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : { x: p.pos.x, z: p.pos.z };
    G.debug.teleport(sp.x, sp.z);
    p.teleport(sp.x, NaN, sp.z, sp.yaw || 0);
    p.heal(1000);
    G.police.clear();
    G.inventory.clear(); // earlier scenarios may leave full magazines / items behind
    G.inventory.startingLoadout();
    if (G.debug.seedRandom) G.debug.seedRandom(80);
    G.debug.setTime(13);
    G.economy.set(200000, 'test');
    window.__ecoAch = 0;
    G.events.on('money:change', (e) => {
      if (e && e.reason === 'achievement') window.__ecoAch += e.delta;
    });
    G.debug.advance(0.3, { render: false });
    return { money: G.economy.money, errors: G.debug.errors.length, home: G.economy.properties.homeId(), shopEnts: [...G.entities.byType('shop')].length };
  });
  h.assert(base.money === 200000, 'economy.set works (got ' + base.money + ')');
  h.assert(!!base.home, 'a free home safehouse exists (' + base.home + ')');

  // ---- buy / sell in every shop type ---------------------------------------------------------------
  const shop = await h.evalG((G) => {
    const E = G.economy;
    const S = G.shops;
    const I = G.inventory;
    const p = G.player;
    const o = {};
    const cat = S.CATALOG;
    // konbini
    const kit = cat.convenience_store.tabs[0].items.find((x) => x.give && x.give.item);
    let c0 = I.count(kit.give.item);
    let m0 = E.money;
    o.konbini = S.buy('convenience_store', kit.id) && I.count(kit.give.item) === c0 + (kit.give.n || 1) && E.money === m0 - kit.price;
    // restaurant meal → buff + stat
    const meal = cat.restaurant.items.find((x) => x.buff);
    const meals0 = G.stats.get('mealsEaten');
    m0 = E.money;
    o.restaurant = S.buy('restaurant', meal.id) && E.money === m0 - meal.price && G.stats.get('mealsEaten') === meals0 + 1 && E.buffs.has(meal.buff.name);
    // bar drink → drunk
    const drink = cat.bar.items.find((x) => x.drink);
    o.bar = S.buy('bar', drink.id) && E.buffs.level('drunk') > 0;
    E.buffs.clear('drunk');
    // gun shop: weapon, ammo, locked tier
    m0 = E.money;
    o.gun = S.buy('gun_shop', 'w_pistol') && I.has('pistol') && E.money === m0 - G.weapons.defs.pistol.price;
    const a0 = I.ammo('pistol');
    o.ammo = S.buy('gun_shop', 'a_pistol') && I.ammo('pistol') > a0;
    m0 = E.money;
    o.locked = !S.buy('gun_shop', 'w_rpg') && !I.has('rpg') && E.money === m0;
    // hospital
    p.health = 30;
    o.hospital = S.buy('hospital', 'treat') && p.health >= p.maxHealth - 0.5;
    // pawn shop sells
    I.give('gold_bar', 1);
    m0 = E.money;
    const got = S.sell('gold_bar', 1, {});
    o.pawn = got > 0 && E.money === m0 + got && I.count('gold_bar') === 0;
    // cannot overspend
    E.set(50, 'test');
    o.over = !S.buy('gun_shop', 'w_knife') && !E.spend(100, 'test') && E.money === 50 && E.check(100).ok === false && E.check(100).short === 50;
    E.set(200000, 'test');
    // clothing
    const st = S.style;
    m0 = E.money;
    o.clothes = st.buyOutfit({ top: { type: 'hoodie', color: 0xff3d71 } }) && p.character.getAppearance().outfit.top.type === 'hoodie' && E.money < m0 && st.owned.has('top:hoodie');
    m0 = E.money;
    o.clothesFree = st.buyOutfit({ top: { type: 'hoodie', color: 0x2dbfc4 } }) && E.money === m0;
    st.buyOutfit({ top: { type: 'bomber' } });
    o.haircut = st.haircut({ style: 'mohawk' }) && p.character.getAppearance().hair.style === 'mohawk';
    // car dealer → garage
    const P = E.properties;
    const g0 = P.garageList().length;
    m0 = E.money;
    E.set(5000000, 'test');
    m0 = E.money;
    const vid = 'kei_car';
    const price = S.vehicles.price(vid, null);
    o.dealer = S.vehicles.buy(vid) && P.garageList().length === g0 + 1 && E.money === m0 - price;
    const rec = P.garageList()[P.garageList().length - 1];
    o.delivered = !!(rec && rec.live && rec.live.def && rec.live.def.id === vid);
    // mod garage / paint
    const v = rec && rec.live;
    if (v) {
      m0 = E.money;
      o.upgrade = S.vehicles.upgrade(v, 'engine') && (v.upgrades && v.upgrades.engine) === 1 && E.money < m0 && rec.upgrades.engine === 1;
      o.respray = S.vehicles.respray(v, 'coral') && rec.color === 0xff3d71;
      v.health = v.maxHealth * 0.5;
      o.repair = S.vehicles.repair(v) && v.health >= v.maxHealth - 1;
    }
    // casino (rigged results; payouts exact)
    E.set(100000, 'test');
    m0 = E.money;
    const sl = S.games.slots.spin(1000, { instant: true, reels: [5, 5, 5] });
    o.slots = sl && sl.win === 100000 && E.money === m0 - 1000 + 100000;
    m0 = E.money;
    const rl = S.games.roulette.spin(1000, { type: 'red' }, { instant: true, result: 1 });
    const rl2 = S.games.roulette.spin(1000, { type: 'num', n: 7 }, { instant: true, result: 8 });
    o.roulette = rl.win === 2000 && rl2.win === 0 && E.money === m0 + 1000 - 1000;
    m0 = E.money;
    const bj = S.games.blackjack.deal(1000, { player: [{ r: 1, s: 0 }, { r: 13, s: 1 }], dealer: [{ r: 9, s: 2 }, { r: 7, s: 3 }] });
    o.blackjack = !!bj && bj.done && bj.result === 'blackjack' && bj.payout === 2500 && E.money - m0 === 1500 + (G.stats.ACHIEVEMENTS ? 0 : 0) + (G.stats.isUnlocked('blackjack') ? 5000 : 0);
    S.games.blackjack.hand = null;
    const bj2 = S.games.blackjack.deal(1000, { player: [{ r: 10, s: 0 }, { r: 8, s: 1 }], dealer: [{ r: 10, s: 2 }, { r: 6, s: 3 }], deck: [{ r: 10, s: 0 }] });
    S.games.blackjack.stand();
    o.blackjack2 = bj2.result === 'win' && bj2.payout === 2000;
    // arcade / gym / hotel
    const ar = S.games.arcade.finish([300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300], 0);
    o.arcade = ar.score === 1200 && ar.prize > 0 && G.stats.get('arcadeBest') === 1200;
    const xp0 = G.stats.skill('strength').xp;
    S.games.gym.finish('bench', 8, 8);
    o.gym = G.stats.skill('strength').xp > xp0 && G.stats.get('gymSessions') === 1;
    G.debug.setTime(22);
    m0 = E.money;
    o.hotel = S.games.stayAt(null, 'night') && Math.floor(G.time.hour) === 8 && E.money < m0;
    G.debug.setTime(13);
    // bank
    m0 = E.money;
    const b0 = E.bank;
    o.bank = E.deposit(10000) && E.bank === b0 + 10000 && E.money === m0 - 10000 && E.withdraw(4000) && E.money === m0 - 6000;
    o.atm = typeof E.openAtm === 'function';
    return { o, errors: G.debug.errors.length, slotJackpots: G.stats.get('slotJackpots') };
  });
  for (const k in shop.o) h.assert(shop.o[k] === true, 'shop: ' + k + ' (' + JSON.stringify(shop.o[k]) + ')');
  h.assert(shop.errors === base.errors, 'no errors while shopping (' + (shop.errors - base.errors) + ')');

  // ---- every shop screen opens ----------------------------------------------------------------------
  const ui = await h.evalG((G) => {
    const p = G.player;
    const types = ['convenience_store', 'restaurant', 'bar', 'gun_shop', 'clothing_shop', 'barber', 'car_dealer', 'mod_garage', 'gas_station', 'pawn_shop', 'bank', 'hospital', 'police_station', 'hotel', 'gym', 'arcade', 'casino', 'marina', 'hangar', 'farm'];
    const out = {};
    for (const t of types) {
      G.debug.setTime(t === 'bar' ? 21 : 13);
      const ok = G.shops.open({ type: t, name: 'テスト' + t, x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: 0 });
      out[t] = ok && !!G.ui.panelOpen ? G.ui.panelOpen : false;
      if (G.ui.panelOpen) G.ui.closePanel();
    }
    G.debug.setTime(3);
    out.closed = G.shops.open({ type: 'gun_shop', name: '閉店', x: p.pos.x, z: p.pos.z }) === false;
    G.debug.setTime(13);
    if (G.ui.panelOpen) G.ui.closePanel();
    // phone apps
    const apps = ['bank', 'realestate', 'garage', 'stocks', 'stats'];
    const reg = G.ui.phoneApps || [];
    out.apps = apps.filter((id) => reg.some((a) => a.id === id)).length;
    return { out, errors: G.debug.errors.length };
  });
  for (const k in ui.out) if (k !== 'apps' && k !== 'closed') h.assert(!!ui.out[k], 'shop screen opens: ' + k + ' (' + ui.out[k] + ')');
  h.assert(ui.out.closed, 'gun shop is closed at 03:00');
  h.assert(ui.out.apps === 5, 'economy phone apps registered (' + ui.out.apps + '/5)');
  h.assert(ui.errors === base.errors, 'no errors opening shops (' + (ui.errors - base.errors) + ')');

  // ---- hold-up -------------------------------------------------------------------------------------
  await h.evalG((G) => {
    const p = G.player;
    const poi = G.world.poisNear(p.pos.x, p.pos.z, 3000, 'convenience_store')[0];
    window.__eco = { crimes: [], poi: poi ? poi.id : null };
    G.events.on('crime', (e) => window.__eco.crimes.push(e.type));
    const npc = G.npcs.spawn({ pos: { x: p.pos.x + 3, y: NaN, z: p.pos.z }, preset: 'clerk', behavior: 'idle', persistent: true });
    npc.isClerk = true;
    npc.workplace = poi || { id: 'test_konbini', type: 'convenience_store', x: p.pos.x, z: p.pos.z };
    window.__eco.npc = npc;
    window.__eco.m0 = G.economy.money;
    window.__eco.started = G.shops.startRobbery(npc, { scripted: true });
  });
  await h.evalG((G) => G.debug.advance(9.5, { render: false }));
  const rob = await h.evalG((G) => {
    const e = window.__eco;
    const r = { started: e.started, gained: G.economy.money - e.m0, crimes: e.crimes.filter((c) => c === 'robbery').length, holdups: G.stats.get('holdups'), running: !!G.shops.robbery, wanted: G.police.level, unlocked: G.stats.isUnlocked('holdup') };
    r.again = G.shops.startRobbery(e.npc, { scripted: true });
    G.police.clear();
    G.npcs.despawn(e.npc);
    return r;
  });
  h.assert(rob.started, 'hold-up starts on a clerk');
  h.assert(rob.gained > 0, 'hold-up pays out (' + rob.gained + ')');
  h.assert(rob.crimes > 0, 'hold-up reports robbery crimes (' + rob.crimes + ')');
  h.assert(!rob.running && rob.holdups === 1 && rob.unlocked, 'hold-up ends, counts and unlocks its achievement');
  h.assert(!rob.again, 'the same register cannot be robbed again right away');

  // real input path: aim a pistol at a clerk standing in front → the hold-up starts by itself
  const aim = await h.evalG((G) => {
    const p = G.player;
    G.inventory.give('pistol', 1);
    G.inventory.equip('pistol');
    const f = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) };
    const npc = G.npcs.spawn({ pos: { x: p.pos.x + f.x * 4, y: NaN, z: p.pos.z + f.z * 4 }, yaw: p.yaw + Math.PI, preset: 'clerk', behavior: 'idle', persistent: true });
    npc.isClerk = true;
    npc.workplace = { id: 'test_aim_shop', type: 'convenience_store', x: npc.pos.x, z: npc.pos.z };
    window.__eco.aimNpc = npc;
    G.input.simulate({ buttons: { aim: true } });
    G.debug.advance(1.5, { render: false });
    const r = { robbing: !!G.shops.robbery, aiming: p.aiming, target: !!p.aimTarget };
    G.input.simulate(null);
    G.debug.advance(2.6, { render: false });
    r.stopped = !G.shops.robbery;
    G.police.clear();
    G.npcs.despawn(npc);
    return r;
  });
  h.assert(aim.robbing, 'aiming a gun at a clerk starts a hold-up (' + JSON.stringify(aim) + ')');
  h.assert(aim.stopped, 'lowering the gun ends the hold-up');

  // ---- safehouse + garage across a simulated reload --------------------------------------------------
  const prop = await h.evalG((G) => {
    const E = G.economy;
    const P = E.properties;
    const safes = P.list.filter((x) => x.kind === 'safehouse' && !x.owned).sort((a, b) => a.price - b.price);
    const target = safes[0];
    E.set(target.price + 500000, 'test');
    const m0 = E.money;
    const a0 = window.__ecoAch;
    const res = P.buy(target.id);
    const o = { ok: res.ok, paid: m0 - E.money + (window.__ecoAch - a0) === target.price, owned: P.isOwned(target.id), twice: P.buy(target.id).ok === false };
    // store a car
    const p = G.player;
    const v = G.vehicles.spawn('sedan', { pos: { x: p.pos.x + 6, y: NaN, z: p.pos.z }, yaw: 0, color: 0x2dbfc4 }) || G.vehicles.spawn('kei_car', { pos: { x: p.pos.x + 6, y: NaN, z: p.pos.z } });
    const rec = P.store(v, target.id);
    o.stored = !!rec && rec.state === 'stored' && rec.home === target.id;
    o.uid = rec ? rec.uid : null;
    o.model = rec ? rec.id : null;
    o.color = rec ? rec.color : null;
    o.target = target.id;
    o.count = P.garageList().length;
    window.__ecoSnap = G.save.collect();
    o.snapHas = !!(window.__ecoSnap.data && window.__ecoSnap.data.economy && window.__ecoSnap.data.shops && window.__ecoSnap.data.stats);
    return o;
  });
  h.assert(prop.ok && prop.paid && prop.owned && prop.twice, 'safehouse purchase charges once and owns it ' + JSON.stringify(prop));
  h.assert(prop.stored, 'vehicle stored in the new safehouse garage');
  h.assert(prop.snapHas, 'save snapshot contains economy, shops and stats');
  const reload = await h.evalG((G, prop) => {
    const E = G.economy;
    const P = E.properties;
    G.debug.resetState();
    const wiped = !P.isOwned(prop.target) && !P.garageList().some((r) => r.uid === prop.uid);
    G.save.apply(window.__ecoSnap);
    const rec = P.garageList().find((r) => r.uid === prop.uid);
    const o = { wiped, owned: P.isOwned(prop.target), rec: !!rec, count: P.garageList().length };
    if (rec) {
      const v = P.deliver(rec.uid, { free: true });
      o.delivered = !!(rec.live && rec.live.def && rec.live.def.id === prop.model && rec.state === 'out');
      o.color = rec.live ? rec.live.color === prop.color || (rec.live.model && rec.live.model.color === prop.color) : false;
      void v;
      o.back = !!P.store(rec.live, prop.target) && rec.state === 'stored';
    }
    return o;
  }, prop);
  h.assert(reload.wiped, 'resetState wipes property state (simulated reload)');
  h.assert(reload.owned && reload.rec && reload.count === prop.count, 'reload restores the safehouse and garage (' + JSON.stringify(reload) + ')');
  h.assert(reload.delivered && reload.back, 'garage vehicle retrieved and stored again after reload');

  // ---- business income -----------------------------------------------------------------------------
  const biz = await h.evalG((G) => {
    const E = G.economy;
    const P = E.properties;
    const b = P.list.filter((x) => x.kind === 'business' && !x.owned).sort((a, c) => a.price - c.price)[0];
    E.set(b.price + 10000, 'test');
    const ok = P.buy(b.id).ok;
    P.accrue(10);
    const pending = P.get(b.id).pending;
    const m0 = E.money;
    const got = P.collect(b.id);
    return { ok, pending, got, paid: E.money - m0, hourly: P.hourly(b.id), unlocked: G.stats.isUnlocked('entrepreneur') };
  });
  h.assert(biz.ok && biz.pending > 0, 'business accrues income (' + biz.pending + ')');
  h.assert(biz.got > 0 && biz.got === biz.paid, 'collecting pays the pending income (' + biz.got + ')');
  h.assert(biz.unlocked, 'entrepreneur achievement unlocked');

  // ---- stocks ---------------------------------------------------------------------------------------
  const stk = await h.evalG((G) => {
    const E = G.economy;
    const St = E.stocks;
    const before = St.list.map((t) => t.price);
    for (let i = 0; i < 12; i++) St.step();
    const moved = St.list.some((t, i) => t.price !== before[i]);
    const m = St.get('MMT');
    const q0 = m.pending;
    St.shock('MMT', -0.05, 'テスト');
    const queued = m.pending - q0 <= -0.049;
    for (let i = 0; i < 5; i++) St.step();
    const shocked = queued && Math.abs(m.pending) < 0.01;
    E.set(1000000, 'test');
    const t = St.get('HSN');
    const n = Math.max(1, Math.floor(100000 / t.price));
    const price = t.price;
    const m0 = E.money;
    const r = St.buy('HSN', n);
    const gross = price * n;
    const buyOk = r.ok && r.cost === gross + St.fee(gross) && E.money === m0 - r.cost && St.holding('HSN').shares === n;
    const m1 = E.money;
    const price2 = t.price;
    const s = St.sell('HSN', n);
    const sellOk = s.ok && s.proceeds === price2 * n - Math.max(St.fee(price2 * n), Math.round(price2 * n * 0.025)) && E.money === m1 + s.proceeds && !(St.holding('HSN') && St.holding('HSN').shares > 0);
    const over = St.buy('HSN', 1e9).ok === false;
    return { moved, shocked, buyOk, sellOk, over, trades: G.stats.get('stockTrades') };
  });
  h.assert(stk.moved, 'stock prices move over time');
  h.assert(stk.shocked, 'stock shock is queued and applied over the next ticks');
  h.assert(stk.buyOk && stk.sellOk, 'stock trade maths (buy + fee, sell − fee)');
  h.assert(stk.over && stk.trades === 2, 'stock overspend refused, trades counted (' + stk.trades + ')');

  // ---- stats / achievements / save round-trip ----------------------------------------------------------
  const sv = await h.evalG((G) => {
    const E = G.economy;
    const S = G.stats;
    const o = { jackpot: S.isUnlocked('jackpot'), blackjack: S.isUnlocked('blackjack'), arcade: S.isUnlocked('arcade_ace'), spent: S.get('moneySpent') > 0, earned: S.get('moneyEarned') > 0, purchases: S.get('purchases'), completion: S.completion() };
    S.inc('stunts', 3);
    E.set(123456, 'test');
    E.deposit(23456);
    const snap = G.save.collect();
    const bank = E.bank;
    const stunts = S.get('stunts');
    E.set(1, 'test');
    S.set('stunts', 0);
    G.shops.style.owned.delete('top:hoodie');
    G.save.apply(snap);
    o.restored = E.money === 100000 && E.bank === bank && S.get('stunts') === stunts && G.shops.style.owned.has('top:hoodie') && S.isUnlocked('jackpot');
    o.look = G.player.character.getAppearance().hair.style === 'mohawk';
    return { o, errors: G.debug.errors.length };
  });
  for (const k of ['jackpot', 'blackjack', 'arcade', 'spent', 'earned', 'restored', 'look']) h.assert(sv.o[k] === true, 'stats/save: ' + k);
  h.assert(sv.o.purchases >= 5, 'purchases counted (' + sv.o.purchases + ')');
  h.assert(sv.o.completion > 0 && sv.o.completion < 100, 'completion % (' + sv.o.completion + ')');

  // ---- entrance markers stream (no permanent 'shop' entities) ------------------------------------------
  const ent = await h.evalG((G) => {
    const p = G.player;
    const poi = G.world.poisNear(p.pos.x, p.pos.z, 4000, 'restaurant')[0] || G.world.poisNear(p.pos.x, p.pos.z, 4000, 'bar')[0];
    if (!poi) return { skip: true };
    G.debug.teleport(poi.x, poi.z);
    p.teleport(poi.x + Math.sin(poi.yaw) * 5, NaN, poi.z + Math.cos(poi.yaw) * 5, poi.yaw + Math.PI);
    G.debug.setTime(13);
    G.debug.advance(1.2, { render: false });
    const e = G.shops.entranceFor(poi);
    const acts = e ? e.getInteractions(p) : [];
    return { has: !!e, type: e ? e.type : null, acts: acts.map((a) => a.id), shopEnts: [...G.entities.byType('shop')].length, errors: G.debug.errors.length };
  });
  if (!ent.skip) {
    h.assert(ent.has && ent.type === 'marker', 'shop entrance marker streamed in (' + ent.type + ')');
    h.assert(ent.acts.includes('shop'), 'entrance offers the shop interaction (' + ent.acts.join(',') + ')');
  }

  // ---- map-eco wiring: gadget rows in the gun shop, hero-district discount, ferris wheel ticket -----
  const wire = await h.evalG((G) => {
    const o = {};
    const E = G.economy;
    const S = G.shops;
    const Gd = G.gadgets;
    E.set(2000000, 'test');
    // gadgets: listed from G.gadgets.shopItems(), bought as gadget_<id>, owned state shown
    const list = Gd.shopItems();
    const notOwned = list.find((g) => !g.owned && g.price > 0 && g.price < 200000);
    const ownedOne = list.find((g) => g.owned);
    o.gadgets = list.length;
    o.target = notOwned ? notOwned.id : null;
    const gun = G.world.pois.find((q) => q.type === 'gun_shop');
    if (notOwned) {
      const m0 = E.money;
      o.bought = S.buy('gun_shop', notOwned.id, { poi: gun });
      o.unlocked = Gd.has(notOwned.gadget);
      o.paid = m0 - E.money;
      o.again = S.buy('gun_shop', notOwned.id, { poi: gun }); // owned now → refused
    }
    if (ownedOne) o.ownedRefused = S.buy('gun_shop', ownedOne.id, { poi: gun }) === false;
    // the panel lists the tab with an owned row
    G.debug.setTime(13);
    S.open(gun || 'gun_shop');
    o.tabs = [...document.querySelectorAll('.mg-tab')].map((n) => n.textContent.trim());
    if (G.ui.panelOpen) G.ui.closePanel();
    // hero discount: memory.discountAt(pos) → price and 割引 badge
    const kon = G.world.pois.find((q) => q.type === 'convenience_store');
    const M = G.worldEvents && G.worldEvents.memory;
    if (kon && M) {
      const plain = E.price(10000, { poi: kon, noDiscount: true });
      M.addHero(kon, 1, 'test');
      o.disc = E.discountAt(kon);
      const cut = E.price(10000, { poi: kon });
      const plain2 = E.price(10000, { poi: kon, noDiscount: true });
      o.discOk = o.disc > 0.1 && Math.abs(cut - plain2 * (1 - o.disc)) <= 100 && plain > 0;
      S.open(kon);
      o.badge = [...document.querySelectorAll('.mg-panel *')].some((n) => n.children.length === 0 && /割引/.test(n.textContent));
      if (G.ui.panelOpen) G.ui.closePanel();
      M.reset();
    }
    // ferris wheel: ¥500 on landmark:ride {on:true}, once per ride, one toast
    const toasts = [];
    const orig = G.ui.notify;
    G.ui.notify = function (t, opt) {
      toasts.push(String(t));
      return orig.apply(this, arguments);
    };
    try {
      const fw = G.world.pois.find((q) => q.type === 'ferris_wheel') || null;
      const m0 = E.money;
      G.events.emit('landmark:ride', { poi: fw, on: true });
      G.events.emit('landmark:ride', { poi: fw, on: true }); // duplicate start: not charged twice
      o.ride = m0 - E.money;
      o.rideToasts = toasts.length;
      G.events.emit('landmark:ride', { poi: fw, on: false });
      // broke: free ride, still one toast
      E.set(100, 'test');
      toasts.length = 0;
      G.events.emit('landmark:ride', { poi: fw, on: true });
      o.broke = E.money === 100 && toasts.length === 1;
      G.events.emit('landmark:ride', { poi: fw, on: false });
    } finally {
      G.ui.notify = orig;
    }
    E.set(E.startMoney || 5000, 'test');
    return o;
  });
  h.log('wiring ' + JSON.stringify(wire));
  h.assert(wire.gadgets > 0 && wire.target && wire.bought === true && wire.unlocked === true && wire.paid > 0 && wire.again === false, 'gun shop sells gadget_<id> items that unlock the gadget');
  h.assert(wire.ownedRefused !== false && wire.tabs.includes('ガジェット'), 'gadget tab listed, owned gadgets are not sold again (' + wire.tabs.join('/') + ')');
  h.assert(wire.discOk && wire.badge, 'hero-district discount lowers prices and shows a 割引 badge (' + wire.disc + ')');
  h.assert(wire.ride === 500 && wire.rideToasts === 1 && wire.broke, 'ferris wheel ride charges ¥500 once with one toast (' + wire.ride + ', ' + wire.rideToasts + ')');
  // ---- arrest fine scales with the cash on hand and the wanted level ---------------------------------
  const fine = await h.evalG((G) => {
    const E = G.economy;
    const keep = E.money;
    const o = {};
    E.set(5000, 'test');
    o.f = [1, 2, 3, 4, 5].map((l) => E.penaltyFor('arrest', l));
    E.set(300, 'test');
    o.broke = [1, 2].map((l) => E.penaltyFor('arrest', l));
    E.set(1000000, 'test');
    o.rich = [1, 5].map((l) => E.penaltyFor('arrest', l));
    E.set(5000, 'test');
    o.paid = E.chargePenalty('arrest', 1);
    o.left = E.money;
    E.set(keep, 'test');
    return o;
  });
  h.log('arrest fines ' + JSON.stringify(fine));
  const mono = fine.f.every((v, i) => i === 0 || v >= fine.f[i - 1]);
  h.assert(fine.f[0] <= 1250 && fine.f[1] <= 1750 && fine.f[0] > 0 && mono && fine.f[4] >= 4000 && fine.f[4] <= 4250, 'arrest fine at ¥5,000 cash: ≤25 % at 1 star, ≤35 % at 2, grows with the level, ~85 % at 5 (' + fine.f.join('/') + ')');
  h.assert(fine.broke.every((v) => v <= 105) && fine.rich[0] === 54000 && fine.rich[1] === 70000, 'a broke player keeps most of the cash; a rich player pays the full fine (' + fine.broke.join('/') + ', ' + fine.rich.join('/') + ')');
  h.assert(fine.paid === fine.f[0] && fine.left === 5000 - fine.f[0], 'chargePenalty takes the capped fine (' + fine.paid + ')');
  h.assert(sv.errors === base.errors && (ent.skip || ent.errors === base.errors), 'no errors in economy scenario');
  h.log('economy: robbery ¥' + rob.gained + ', business ¥' + biz.got + '/10h, completion ' + sv.o.completion + '%');
};
