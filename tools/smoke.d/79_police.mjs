// Police (G.police; src/entities/police.js, pol_*.js): unseen crimes go unnoticed, a witnessed
// assault gives one star after the phone call, a cop witness reports at once, escalation to 6
// spawns the right unit kinds within the quality caps, losing sight → search area → clear, the
// arrest flow at level 1 when standing still, bribe, restricted zone trespass, roadblock + spike
// strip, everything cleaned up after clear and after a teleport.
//
// Positions come from queries (POIs, lanes), never hard-coded.

export const timeout = 900;

export default async (page, h) => {
  // ---- setup: a street in the city at noon --------------------------------------------------------
  const setup = await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    if (G.npcs.scenes) G.npcs.scenes.clear();
    if (G.traffic && G.traffic.clear) G.traffic.clear();
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    G.npcs.ambient = false;
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    p.setInvincible(true);
    G.police.reset();
    G.debug.seedRandom(79);
    G.debug.setTime(12);
    G.debug.setWeather('clear');
    const shop = G.world.pois.find((q) => q.type === 'convenience_store' && G.world.districtAt(q.x, q.z) && G.world.biomeAt(q.x, q.z) === 'urban') || G.world.pois.find((q) => q.type === 'convenience_store');
    const nl = G.roads.nearestLane(shop.x, shop.z, 120);
    const sw = G.roads.nearestSidewalk(nl.x, nl.z, 30) || nl;
    G.debug.teleport(sw.x, sw.z);
    p.teleport(sw.x, NaN, sw.z, 0);
    G.debug.settle(20000);
    G.debug.advance(0.3, { render: false });
    const need = ['reportCrime', 'setLevel', 'clear', 'reset', 'bribe', 'bribeFee', 'isCop', 'setLocked', 'setIgnorePlayer', 'suspects', 'spawnUnit', 'spawnSuspect', 'stats'];
    window.__polHome = { x: sw.x, z: sw.z };
    return { at: [Math.round(sw.x), Math.round(sw.z)], missing: need.filter((k) => typeof G.police[k] !== 'function'), level: G.police.level };
  });
  h.log('setup: ' + JSON.stringify(setup));
  h.assert(setup.missing.length === 0, 'police API complete (' + setup.missing + ')');

  // ---- unseen crime: nobody around → no stars --------------------------------------------------------
  const unseen = await h.evalG((G) => {
    const P = G.player;
    const victim = G.npcs.spawn({ pos: { x: P.pos.x + 1.2, y: NaN, z: P.pos.z }, behavior: 'idle', traits: { lawful: 0, brave: 0.2 } });
    G.debug.advance(0.2, { render: false });
    G.combat.dealDamage(victim, 12, { type: 'melee', instigator: P, source: P });
    const incidents = G.police.stats().incidents;
    G.debug.advance(8, { render: false });
    const out = { incidents, level: G.police.level, crimes: G.police.stats().crimes };
    G.debug.advance(16, { render: false });
    out.unnoticed = G.police.stats().unnoticed;
    out.after = G.police.level;
    G.npcs.clear();
    return out;
  });
  h.log('unseen: ' + JSON.stringify(unseen));
  h.assert(unseen.incidents >= 1 && unseen.level === 0 && unseen.after === 0, 'an unseen assault gives no stars');
  h.assert(unseen.unnoticed >= 1, 'the unseen incident expires unnoticed');

  // ---- witnessed assault: a civilian phones it in → 1 star ------------------------------------------
  const wit = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    const w = [];
    for (let i = 0; i < 4; i++) w.push(G.npcs.spawn({ pos: { x: P.pos.x + 7 + i, y: NaN, z: P.pos.z + 4 }, preset: 'civilian_m', behavior: 'idle', traits: { lawful: 1, brave: 0.6 } }));
    const victim = G.npcs.spawn({ pos: { x: P.pos.x + 1.2, y: NaN, z: P.pos.z }, behavior: 'idle', traits: { lawful: 0 } });
    G.debug.advance(0.3, { render: false });
    const t0 = G.time.game;
    G.combat.dealDamage(victim, 12, { type: 'melee', instigator: P, source: P });
    const immediate = G.police.level;
    let t = -1;
    for (let i = 0; i < 60 && G.police.level === 0; i++) G.debug.advance(0.25, { render: false });
    if (G.police.level > 0) t = G.time.game - t0;
    const st = G.police.stats();
    const out = { immediate, level: G.police.level, t: Math.round(t * 10) / 10, by: st.witnessReports, state: G.police.state, search: !!st.search };
    G.police.reset();
    G.npcs.clear();
    return out;
  });
  h.log('witness: ' + JSON.stringify(wit));
  h.assert(wit.immediate === 0 && wit.level === 1 && wit.by >= 1 && wit.t > 2, 'a witnessed assault gives 1 star after the phone call (' + wit.t + ' s)');
  h.assert(wit.state === 'search' && wit.search, 'a phone report starts a search around the scene');

  // ---- a cop witness reports at once --------------------------------------------------------------------
  const cop = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    const yaw = Math.atan2(P.pos.x - (P.pos.x + 9), P.pos.z - (P.pos.z + 6));
    const off = G.police.spawnOfficer('officer', { pos: { x: P.pos.x + 9, y: NaN, z: P.pos.z + 6 }, yaw });
    const victim = G.npcs.spawn({ pos: { x: P.pos.x - 1.2, y: NaN, z: P.pos.z }, behavior: 'idle', traits: { lawful: 0 } });
    G.debug.advance(0.3, { render: false });
    G.combat.dealDamage(victim, 12, { type: 'melee', instigator: P, source: P });
    const out = { level: G.police.level, state: G.police.state, copSeen: G.police.stats().copSeen, isCop: G.police.isCop(off.npc) };
    G.debug.advance(2, { render: false });
    out.mode = off.mode;
    G.police.reset();
    G.npcs.clear();
    return out;
  });
  h.log('cop witness: ' + JSON.stringify(cop));
  h.assert(cop.level >= 1 && cop.copSeen >= 1 && cop.state === 'pursuit' && cop.isCop, 'a cop witness reports at once (level ' + cop.level + ')');

  // ---- escalation 1 → 6: the right unit kinds, within the caps -------------------------------------------
  const esc = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    const t0 = performance.now();
    const rows = [];
    let over = '';
    for (let l = 1; l <= 6; l++) {
      G.police.setLevel(l);
      const kinds = {};
      let maxVeh = 0;
      let maxAir = 0;
      let maxFoot = 0;
      for (let i = 0; i < 16; i++) {
        G.debug.advance(0.5, { render: false });
        const st = G.police.stats();
        maxVeh = Math.max(maxVeh, st.veh);
        maxAir = Math.max(maxAir, st.air);
        maxFoot = Math.max(maxFoot, st.onFoot);
        if (st.veh > st.caps.veh || st.air > st.caps.air || st.onFoot > st.caps.foot + 3) over += l + ':' + st.veh + '/' + st.air + '/' + st.onFoot + ' ';
        for (const u of G.police.units) if (!u.standing) kinds[u.kind === 'car' || u.kind === 'adopted' ? u.def : u.kind] = 1;
        for (const o of G.police.officers) if (o.alive) kinds['o_' + o.kind] = 1;
      }
      const st = G.police.stats();
      rows.push({ l, kinds: Object.keys(kinds).sort().join(','), veh: maxVeh, air: maxAir, foot: maxFoot, first: st.firstResponse[l] });
    }
    const st = G.police.stats();
    return { rows, over, caps: st.caps, spawned: st.spawned, peak: st.peak, ms: Math.round(performance.now() - t0), errors: G.debug.errors.length, dist: G.police.units.map((u) => (u.v ? Math.round(Math.hypot(u.v.pos.x - P.pos.x, u.v.pos.z - P.pos.z)) : -1)).join(',') };
  });
  h.log('escalation: ' + JSON.stringify(esc));
  const kindsAt = (l) => (esc.rows[l - 1] ? esc.rows[l - 1].kinds.split(',') : []);
  h.assert(esc.over === '', 'unit counts stay within the quality caps (' + esc.over + ')');
  h.assert(kindsAt(1).includes('police') && kindsAt(1).includes('o_officer'), 'level 1 fields a cruiser and officers');
  h.assert(kindsAt(3).includes('heli') && kindsAt(3).includes('o_marksman'), 'level 3 adds a police helicopter with a marksman');
  h.assert(kindsAt(4).includes('swat_van') && kindsAt(4).includes('o_swat'), 'level 4 fields SWAT vans and SWAT');
  h.assert(kindsAt(5).includes('apc') && kindsAt(5).includes('attack') && kindsAt(5).includes('o_soldier'), 'level 5 fields the army: APCs, soldiers, armed helicopter');
  h.assert(kindsAt(6).includes('tank'), 'level 6 fields tanks');
  h.assert(esc.errors === 0, 'no errors while escalating');

  // ---- losing sight → search area → clear → everything stands down and is removed --------------------
  const sc = await h.evalG((G) => {
    G.police.reset();
    G.police.setLevel(2);
    for (let i = 0; i < 16; i++) G.debug.advance(0.5, { render: false });
    const fielded = G.police.units.length;
    G.debug.policeBlind(true);
    let t = 0;
    while (t < 10 && G.police.state !== 'search') {
      G.debug.advance(0.25, { render: false });
      t += 0.25;
    }
    const tSearch = G.police.state === 'search' ? t : -1;
    const s0 = G.police.stats().search;
    let rMax = s0 ? s0.r : 0;
    let tClear = -1;
    for (let i = 0; i < 120; i++) {
      G.debug.advance(0.5, { render: false });
      const s = G.police.stats().search;
      if (s && s.r > rMax) rMax = s.r;
      if (G.police.level === 0) {
        tClear = t + i * 0.5;
        break;
      }
    }
    const escapes = G.police.stats().escapes;
    let left = -1;
    for (let i = 0; i < 160; i++) {
      if (!G.police.units.length && !G.police.officers.length) {
        left = i;
        break;
      }
      G.debug.advance(1, { render: false });
    }
    G.debug.policeBlind(false);
    const out = { fielded, tSearch, r0: s0 ? s0.r : 0, rMax, tClear, escapes, left, busted: G.player.state === 'busted' || G.police.stats().arrests > 0, units: G.police.units.length, officers: G.police.officers.length, state: G.police.state, search: G.police.stats().search };
    G.police.reset();
    return out;
  });
  h.log('search: ' + JSON.stringify(sc));
  h.assert(sc.fielded >= 1 && sc.tSearch >= 0 && sc.r0 > 0, 'losing sight starts a search around the last known position');
  h.assert(sc.rMax > sc.r0, 'the search area grows');
  h.assert(sc.tClear > 0 && sc.escapes >= 1 && sc.state === 'none' && !sc.search && !sc.busted, 'staying out of sight clears the wanted level');
  h.assert(sc.left >= 0 && sc.units === 0 && sc.officers === 0, 'all units are cleaned up after the clear (' + sc.left + ' s)');

  // ---- arrest at level 1 when standing still ----------------------------------------------------------
  const ar = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    G.police.setLevel(1);
    const off = G.police.spawnOfficer('officer', { pos: { x: P.pos.x + 7, y: NaN, z: P.pos.z + 3 }, yaw: Math.atan2(-7, -3) });
    let busted = -1;
    let progress = 0;
    const onP = (e) => {
      if (e && e.t > progress) progress = e.t;
    };
    G.events.on('police:arrestProgress', onP);
    for (let i = 0; i < 80; i++) {
      G.debug.advance(0.25, { render: false });
      if (P.state === 'busted') {
        busted = i * 0.25;
        break;
      }
    }
    G.events.off('police:arrestProgress', onP);
    const out = { busted, progress: Math.round(progress * 10) / 10, mode: off.mode, arrests: G.police.stats().arrests };
    G.debug.advance(1, { render: false });
    out.levelAfter = G.police.level;
    P.respawn();
    G.debug.advance(0.5, { render: false });
    out.state = P.state;
    G.police.reset();
    G.npcs.clear();
    const h0 = window.__polHome;
    P.teleport(h0.x, NaN, h0.z, 0);
    G.debug.settle(5000);
    return out;
  });
  h.log('arrest: ' + JSON.stringify(ar));
  h.assert(ar.busted > 0 && ar.arrests >= 1, 'an officer arrests a player who stands still at level 1 (' + ar.busted + ' s)');
  h.assert(ar.levelAfter === 0, 'the arrest clears the wanted level');

  // ---- bribe --------------------------------------------------------------------------------------------
  const br = await h.evalG((G) => {
    G.police.reset();
    G.police.setLevel(3);
    const fee = G.police.bribeFee();
    G.debug.give('money', fee + 1000);
    const m0 = G.economy.money;
    const ok = G.police.bribe();
    const out = { fee, ok, paid: m0 - G.economy.money, level: G.police.level, bribes: G.police.stats().bribes };
    G.police.setLevel(1);
    G.economy.spend(G.economy.money, 'test');
    out.poor = G.police.bribe();
    out.poorLevel = G.police.level;
    // the in-game route: the fixer contact on the phone
    const fx = G.phone && G.phone.contacts ? G.phone.contacts.find((c) => c.id === 'fixer') : null;
    out.contact = !!fx;
    if (fx) {
      G.debug.give('money', G.police.bribeFee() + 10);
      fx.onCall(fx);
      out.viaPhone = G.police.level;
    }
    G.police.reset();
    return out;
  });
  h.log('bribe: ' + JSON.stringify(br));
  h.assert(br.fee > 0 && br.ok === true && br.paid === br.fee && br.level === 0, 'a bribe pays the fee for the level and clears it');
  h.assert(br.poor === false && br.poorLevel === 1, 'no money, no bribe');
  h.assert(!br.contact || br.viaPhone === 0, 'calling the fixer on the phone pays the bribe');

  // ---- lock / ignore ----------------------------------------------------------------------------------
  const lk = await h.evalG((G) => {
    G.police.reset();
    G.police.setLocked(3);
    const a = G.police.level;
    G.police.clear();
    const b = G.police.level;
    G.police.setLevel(5);
    const c = G.police.level;
    G.police.setLocked(null);
    G.police.clear();
    const d = G.police.level;
    G.police.setIgnorePlayer(true);
    G.police.reportCrime('murder', G.player.pos, { severity: 1 });
    const e = G.police.level;
    G.police.setIgnorePlayer(false);
    G.police.reportCrime('murder', G.player.pos, { severity: 1 });
    const f = G.police.level;
    G.police.reset();
    return { a, b, c, d, e, f };
  });
  h.log('lock: ' + JSON.stringify(lk));
  h.assert(lk.a === 3 && lk.b === 3 && lk.c === 3 && lk.d === 0, 'setLocked pins the level until unlocked');
  h.assert(lk.e === 0 && lk.f >= 2, 'setIgnorePlayer suppresses reports; a direct murder report gives 2+ stars');

  // ---- restricted zone ------------------------------------------------------------------------------------
  const rz = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    const base = G.world.pois.find((q) => q.type === 'military_base');
    if (!base) return { none: true };
    P.teleport(base.x, NaN, base.z, 0);
    G.debug.settle(10000);
    let t = -1;
    for (let i = 0; i < 40; i++) {
      G.debug.advance(0.25, { render: false });
      if (G.police.level > 0) {
        t = i * 0.25;
        break;
      }
    }
    const out = { t, level: G.police.level, crimes: G.police.stats().crimes };
    G.police.reset();
    const h0 = window.__polHome;
    P.teleport(h0.x, NaN, h0.z, 0);
    G.debug.settle(10000);
    G.debug.advance(0.5, { render: false });
    G.police.reset();
    return out;
  });
  h.log('restricted: ' + JSON.stringify(rz));
  h.assert(rz.none || (rz.level >= 4 && rz.t >= 1), 'trespassing on the military base gives 4+ stars after a warning');

  // ---- roadblock + spike strip ------------------------------------------------------------------------
  const rb = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    G.police.setLocked(3);
    const nl = G.roads.nearestLane(P.pos.x, P.pos.z, 80);
    const pt = G.roads.lanePoint(nl.lane, nl.s + 40, {});
    const r = G.police.spawnUnit('roadblock', { pos: { x: pt.x, y: pt.y, z: pt.z }, dir: { x: pt.dx, z: pt.dz }, level: 3 });
    if (!r) return { none: true };
    const yaw = Math.atan2(r.dx, r.dz);
    const tmp = G.vehicles.spawn('sedan', { pos: { x: r.stripX, y: NaN, z: r.stripZ }, yaw });
    const wz = tmp.model.wheels[0].pos.z;
    G.vehicles.despawn(tmp);
    const car = G.vehicles.spawn('sedan', { pos: { x: r.stripX - r.dx * wz, y: NaN, z: r.stripZ - r.dz * wz }, yaw });
    for (let i = 0; i < 6; i++) G.debug.advance(0.1, { render: false });
    const popped = car.model.wheels.filter((w) => w.popped).length;
    const out = { cars: r.cars.length, guards: r.guards ? r.guards.length : -1, items: r.items.length, strip: r.strip.length, popped, spikes: G.police.stats().spikes, roadblocks: G.police.roadblocks.length };
    G.vehicles.despawn(car);
    G.police.setLocked(null);
    G.police.reset();
    out.after = G.police.roadblocks.length;
    out.units = G.police.units.length;
    return out;
  });
  h.log('roadblock: ' + JSON.stringify(rb));
  h.assert(rb.none || (rb.cars >= 2 && rb.items >= 2 && rb.strip >= 1 && rb.roadblocks === 1), 'a roadblock places cars, barricades and a spike strip');
  h.assert(rb.none || (rb.popped >= 1 && rb.spikes >= 1), 'the spike strip pops tyres');
  h.assert(rb.none || (rb.after === 0 && rb.units === 0), 'the roadblock is removed on reset');

  // ---- teleport: the field left behind is removed --------------------------------------------------------
  const tp = await h.evalG((G) => {
    const P = G.player;
    G.police.reset();
    G.police.setLevel(4);
    for (let i = 0; i < 20; i++) G.debug.advance(0.5, { render: false });
    const fielded = G.police.units.length;
    const officers = G.police.officers.length;
    const far = G.world.pois.find((q) => q.type === 'convenience_store' && Math.hypot(q.x - P.pos.x, q.z - P.pos.z) > 1500);
    const nl = G.roads.nearestLane(far.x, far.z, 200);
    P.teleport(nl.x, NaN, nl.z, 0);
    G.debug.settle(10000);
    G.debug.advance(0.5, { render: false });
    let behind = 0;
    for (const u of G.police.units) if (u.v && Math.hypot(u.v.pos.x - P.pos.x, u.v.pos.z - P.pos.z) > 400) behind++;
    let offBehind = 0;
    for (const o of G.police.officers) if (o.npc && Math.hypot(o.npc.pos.x - P.pos.x, o.npc.pos.z - P.pos.z) > 400) offBehind++;
    const out = { fielded, officers, behind, offBehind, level: G.police.level, state: G.police.state, relocations: G.police.stats().relocations };
    G.police.clear();
    for (let i = 0; i < 160 && (G.police.units.length || G.police.officers.length); i++) G.debug.advance(1, { render: false });
    out.units = G.police.units.length;
    out.left = G.police.officers.length;
    out.errors = G.debug.errors.length;
    G.police.reset();
    const h0 = window.__polHome;
    P.teleport(h0.x, NaN, h0.z, 0);
    G.debug.settle(10000);
    return out;
  });
  h.log('teleport: ' + JSON.stringify(tp));
  h.assert(tp.fielded >= 2 && tp.behind === 0 && tp.offBehind === 0, 'units left far behind by a teleport are removed');
  h.assert(tp.units === 0 && tp.left === 0, 'everything is cleaned up after clearing at the new place');
  h.assert(tp.errors === 0, 'no errors');
};
