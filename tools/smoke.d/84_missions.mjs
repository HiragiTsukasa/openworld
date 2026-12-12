// Missions (G.missions / G.news; src/gameplay/missions.js, mis_*.js, content/*.js, news.js):
// the 14-mission story is well formed; four representative missions (opening tutorial, stealth
// heist, heli magnet rescue, finale with ending choice) start → reach a checkpoint → fail →
// retry from the checkpoint → are completed by the debug bot (real step logic), and every entity
// a mission spawned is gone afterwards; three jobs (taxi, firefighter, courier flight) run tasks
// with pay / combo, survive a failed task and clean up when the shift ends; a mid-arc save / load
// round-trip; the ミッション phone app lists story / jobs / records; givers appear at their POI;
// news headlines are generated on triggers and rate limited. Release fixes: the s01 map step
// logs no errors with the map open; a checkpoint retry reuses the player's car (one upright car
// at the pose, a parked car there is cleared) and carries the run totals (time, リトライ n on the
// result card); mission 2 is abandoned from the pause row 「ミッションを中断」 through a confirm
// (no fail card, entities / objective gone, the giver offers it again).
//
// Places come from POIs / world sites (the bot teleports), never hard-coded coordinates.

export const timeout = 420;

export default async (page, h) => {
  // ---- setup + helpers (kept on window for later evalG calls) ---------------------------------------
  const base = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.seedRandom(84);
    G.debug.setTime(12);
    if (G.debug.setWeather) G.debug.setWeather('clear');
    const M = G.missions;
    M.results = false;
    const ev = { start: 0, complete: 0, fail: 0, step: 0, wstart: 0, wtask: 0, wend: 0, news: 0, avail: 0 };
    window.__misEv = ev;
    G.events.on('mission:start', () => ev.start++);
    G.events.on('mission:complete', () => ev.complete++);
    G.events.on('mission:fail', () => ev.fail++);
    G.events.on('mission:available', () => ev.avail++);
    G.events.on('mission:step', () => ev.step++);
    G.events.on('work:start', () => ev.wstart++);
    G.events.on('work:task', () => ev.wtask++);
    G.events.on('work:end', () => ev.wend++);
    G.events.on('news', () => ev.news++);
    // bot until pred(state) or the mission / shift ends
    window.__misBot = async (pred, max) => {
      for (let i = 0; i < (max || 600); i++) {
        const st = M.state();
        if (pred(st)) return st;
        if (!st.active && !st.job) return st;
        if (!(st.job && st.job.gap > 0)) M.bot();
        G.debug.advance(0.35, { render: false });
        await new Promise((r) => setTimeout(r, 0));
      }
      return M.state();
    };
    // tracked entities of the running Run → records for the cleanup check
    window.__misTracked = () => {
      const r = M.run;
      if (!r) return [];
      return Array.from(r.ents.values()).map((x) => ({ e: x.e, kind: x.kind }));
    };
    window.__misLeft = (list) => {
      let left = 0;
      for (const x of list) {
        if (x.kind === 'fire') {
          if (x.e.alive !== false) left++;
          continue;
        }
        if (x.e === G.player.vehicle) continue;
        if (x.kind === 'mesh') {
          if (x.e.group && x.e.group.parent) left++;
          continue;
        }
        if (G.entities.has(x.e)) left++;
      }
      return left;
    };
    const ids = M.story.map((d) => d.id);
    const types = new Set();
    let badReq = 0;
    for (const d of M.story) {
      for (const s of d.steps) types.add(s.type || 'talk');
      for (const r of d.requires || []) if (!ids.includes(r)) badReq++;
    }
    return {
      n: M.story.length,
      chapters: M.story.map((d) => d.chapter).join(','),
      allTypes: Array.from(types).every((t) => !!M.objectives[t]),
      types: types.size,
      badReq,
      avail: M.available().map((d) => d.id),
      replayRefused: M.start('s01', { replay: true }) === false && !M.run, // never completed
      jobs: M.jobs.list.length,
      givers: G.world.pois.filter((p) => p.type === 'mission_giver').length,
    };
  });
  h.log('story ' + base.n + ' missions, ' + base.types + ' objective types; jobs ' + base.jobs);
  h.assert(base.n === 14 && base.chapters === '1,2,3,4,5,6,7,8,9,10,11,12,13,14' && base.badReq === 0, 'story arc of 14 ordered chapters (' + base.chapters + ')');
  h.assert(base.allTypes && base.types >= 18, 'every story step uses a known objective type (' + base.types + ')');
  h.assert(base.avail.join() === 's01', 'only the opening is available on a new game (' + base.avail + ')');
  h.assert(base.jobs >= 13 && base.givers === 6, 'jobs / givers present');

  // ---- four representative missions: start → checkpoint → fail → retry → bot completes ----------------
  for (const [id, choice] of [['s01', 0], ['s05', 0], ['s09', 0], ['s14', 1]]) {
    const r = await h.evalG(async (G, a) => {
      const M = G.missions;
      const ev = window.__misEv;
      for (const d of M.story) if (d.chapter < M.get(a.id).chapter) M.completed.add(d.id);
      const money0 = G.economy.money;
      const out = { started: M.start(a.id, { force: true, teleport: true, botChoice: a.choice }) };
      out.active = M.active && M.active.id;
      // play until the first checkpoint is reached and its objective runs
      let st = await window.__misBot((s) => s.checkpoint > 0 && s.step >= s.checkpoint && !s.waiting, 400);
      out.cp = st.checkpoint;
      out.cpStep = st.step;
      const tracked = window.__misTracked();
      out.tracked = tracked.length;
      const f0 = ev.fail;
      out.fail = M.fail('スモークテスト');
      out.failEv = ev.fail - f0;
      out.leftAfterFail = window.__misLeft(tracked);
      out.lastFail = M.lastFail ? M.lastFail.checkpoint : -1;
      out.objCleared = !M.run && M.state().objective === '';
      // retry from the checkpoint
      out.retry = M.retry(true);
      st = M.state();
      out.retryStep = st.step;
      out.retryActive = st.active;
      st = await window.__misBot((s) => !s.active, 900);
      const tracked2 = out.tracked;
      out.done = M.isCompleted(a.id);
      out.active2 = M.active ? M.active.id : null;
      out.money = G.economy.money - money0;
      out.best = M.best(a.id);
      out.ending = M.flags.ending || null;
      out.why = M.lastFail && !out.done ? 'fail' : '';
      out.runNull = M.run === null;
      out.availAfter = M.available().map((d) => d.id).join(',');
      return out;
    }, { id, choice });
    h.log(id + ': cp ' + r.cp + ' (tracked ' + r.tracked + '), retry→' + r.retryStep + ', done ' + r.done + ', +¥' + r.money + (r.ending ? ', ending ' + r.ending : ''));
    h.assert(r.started && r.active === id, id + ' starts');
    h.assert(r.cp > 0 && r.cpStep >= r.cp, id + ' reaches a checkpoint (' + r.cp + ')');
    h.assert(r.fail && r.failEv === 1 && r.lastFail === r.cp && r.objCleared, id + ' fails with a reason and records the checkpoint');
    h.assert(r.leftAfterFail === 0, id + ' fail removes every mission entity (' + r.leftAfterFail + ' of ' + r.tracked + ' left)');
    h.assert(r.retry && r.retryActive === id && r.retryStep === r.cp, id + ' retries from the checkpoint (step ' + r.retryStep + ')');
    h.assert(r.done && r.runNull && r.money > 0 && r.best && r.best.medal >= 1, id + ' completed by the bot with reward and medal');
    if (id === 's01') h.assert(r.availAfter === 's02,s03', 'completing the opening unlocks chapters 2 and 3 (' + r.availAfter + ')');
    if (id === 's14') h.assert(r.ending === 'B', 'finale choice sets the ending flag (' + r.ending + ')');
    // completion cleanup: nothing tracked survives (checked on a fresh run's records)
    const clean = await h.evalG((G) => {
      let n = 0;
      for (const e of G.npcs.list) if (e.missionKey && !e.missionGiver) n++;
      for (const it of G.entities.all) if (it && it.missionKey && it.alive !== false && it !== G.player.vehicle && !it.missionGiver) n++;
      return n;
    });
    h.assert(clean === 0, id + ' leaves no mission NPCs / items behind (' + clean + ')');
  }

  // ---- replay with medals; results screen; availability -------------------------------------------------
  const rep = await h.evalG(async (G) => {
    const M = G.missions;
    const out = {};
    out.replay = M.start('s01', { replay: true });
    M.results = true;
    const money0 = G.economy.money;
    await window.__misBot((s) => !s.active, 600);
    out.replayMoney = G.economy.money - money0;
    out.resultShown = !!G.ui.activeDialog;
    const host = document.querySelector('.mg-result-host');
    // a clean run (no checkpoint retry) has no リトライ row
    out.noRetryRow = !!host && /タイム/.test(host.textContent) && !/リトライ/.test(host.textContent);
    if (G.ui.activeDialog) G.ui.activeDialog.choose(0);
    M.results = false;
    return out;
  });
  h.assert(base.replayRefused && rep.replay && rep.replayMoney > 0 && rep.resultShown, 'replay of a completed mission pays a reduced reward and shows the results screen ' + JSON.stringify(rep));
  h.assert(rep.noRetryRow, 'a clean run shows no リトライ row on the result card');

  // ---- s01: the map step with the map open logs no errors ---------------------------------------------
  const mp = await h.evalG(async (G) => {
    const M = G.missions;
    const out = { started: M.start('s01', { force: true, teleport: true }) };
    let st = await window.__misBot((s) => s.stepType === 'map' && !s.waiting, 300);
    out.atMap = st.stepType === 'map';
    out.enterText = '';
    const e0 = G.debug.errors.length;
    const goal = M.run && M.run.pos ? M.run.pos.shop : null;
    out.goal = !!goal;
    out.blip = !!G.ui.minimap.getBlip('mis_mapgoal');
    G.minimap.open(); // the radar tap: framed on the target store, its card selected
    G.debug.advance(0.3, { render: false });
    const v = G.minimap.view || {};
    const gx = goal && goal.poi ? goal.poi.x : goal ? goal.x : 0;
    const gz = goal && goal.poi ? goal.poi.z : goal ? goal.z : 0;
    out.framed = !!goal && Math.hypot((v.cx || 0) - gx, (v.cz || 0) - gz) < 40;
    // a pin anywhere else does not count
    const p = G.player.pos;
    G.ui.minimap.setWaypoint(p.x + 60, p.z + 60);
    G.debug.advance(0.5, { render: false });
    G.minimap.close();
    G.debug.advance(0.6, { render: false });
    out.wrongHeld = M.state().stepType === 'map';
    // the target's pin (the card's ここへ向かう sets it at the store)
    G.minimap.open();
    G.ui.minimap.setWaypoint(gx, gz);
    G.debug.advance(1, { render: false });
    out.open = G.minimap.isOpen === true;
    out.held = M.state().stepType === 'map'; // the step waits for the map to close
    G.minimap.close();
    G.debug.advance(0.6, { render: false });
    out.next = M.state().stepType;
    out.blipAfter = !!G.ui.minimap.getBlip('mis_mapgoal');
    out.openRestored = !Object.prototype.hasOwnProperty.call(G.minimap, 'open') || String(G.minimap.open).indexOf('mapFrame') < 0;
    out.errors = G.debug.errors.slice(e0).map((e) => String(e.msg || e).slice(0, 80));
    M.abort();
    return out;
  });
  h.assert(mp.started && mp.atMap && mp.open && mp.held && mp.next === 'goto', 's01 map step: holds while the map is open, goes on once it closes (' + mp.next + ')');
  h.assert(mp.goal && mp.blip && mp.framed && !mp.blipAfter && mp.openRestored, 's01 map step: the target store blinks and the map opens framed on it ' + JSON.stringify(mp));
  h.assert(mp.wrongHeld, 's01 map step: a pin away from the target store does not complete it ' + JSON.stringify(mp));
  h.assert(mp.errors.length === 0, 's01 map step with the map open logs no errors ' + JSON.stringify(mp.errors));

  // ---- s01 (release fix): 乗る never carjacks, the police look away, pocket money at ¥0 --------------
  const tj = await h.evalG(async (G) => {
    const M = G.missions;
    const P = G.player;
    G.economy.set(5000);
    const out = { started: M.start('s01', { force: true, teleport: true }) };
    out.ignore = G.police.ignorePlayer === true;
    let st = await window.__misBot((s) => s.stepType === 'enter' && !s.waiting, 300);
    out.atEnter = st.stepType === 'enter';
    const ken = M.run && M.run.st ? M.run.st.v : null;
    out.blocked = P.jackBlocked() === true;
    // a driven car on a lane, the player 3.2 m beside it (~2 m to its body), Ken's car out of reach
    const spot = G.debug.findDriveSpot ? G.debug.findDriveSpot(P.pos.x, P.pos.z, { length: 60, left: 1.2, right: 1.4 }) : null;
    let L = null;
    let yaw = 0;
    for (const ds of [20, 40, 8]) {
      const r = spot || G.roads.nearestLane(P.pos.x, P.pos.z, 300);
      if (!r || !r.lane) break;
      const lp = G.roads.lanePoint(r.lane, r.s + ds, {});
      L = { x: lp.x, z: lp.z };
      yaw = Math.atan2(lp.dx, lp.dz);
      if (!ken || Math.hypot(ken.pos.x - L.x, ken.pos.z - L.z) > 12) break;
    }
    const occ = G.vehicles.spawn('sedan', { pos: L, yaw });
    G.debug.advance(0.5, { render: false });
    const drv = G.npcs.spawn({ pos: { x: L.x + Math.sin(yaw) * 8, z: L.z + Math.cos(yaw) * 8 } });
    drv.enterVehicle(occ, 0);
    P.teleport(L.x - Math.cos(yaw) * 3.2, NaN, L.z + Math.sin(yaw) * 3.2, yaw);
    G.debug.settle();
    G.debug.advance(0.5, { render: false });
    out.drv = occ.driver === drv;
    out.kenD = ken ? +Math.hypot(ken.pos.x - P.pos.x, ken.pos.z - P.pos.z).toFixed(1) : -1;
    out.inReach = P.nearestVehicle(3.6) === occ;
    out.target = P.enterExitTarget();
    const l = G.input.getActionLabel('enterExit');
    out.label = l ? { visible: l.visible, label: l.label === undefined ? null : l.label } : null;
    out.pill = G.interaction.current ? G.interaction.current.id : null;
    // every button the player could tap here, then a direct call and a tap on the car
    for (const b of ['enterExit', 'interact', 'enterExit']) {
      G.input.simulate({ buttons: { [b]: true } });
      G.debug.advance(0.1, { render: false });
      G.input.simulate(null);
      G.debug.advance(0.6, { render: false });
    }
    out.direct = P.enterVehicle(occ) === false && P.enterVehicle(occ, 1, { passenger: true }) === false;
    G.events.emit('tap:world', { entity: occ, point: occ.pos.clone() });
    G.debug.advance(0.6, { render: false });
    out.notIn = P.vehicle !== occ && occ.driver === drv;
    // crimes while the police look away (a punched NPC, a theft report)
    G.police.reportCrime('assault', P.pos, { severity: 1 });
    G.police.reportCrime('carjack', P.pos, { severity: 1 });
    G.debug.advance(1, { render: false });
    out.level = G.police.level;
    G.vehicles.despawn(occ);
    if (G.npcs.despawn && drv.alive !== false) G.npcs.despawn(drv);
    // Ken's car still completes the step
    st = await window.__misBot((s) => s.stepType !== 'enter', 60);
    out.next = st.stepType;
    // the shop step: no grant with ¥5,000, pocket money once when broke
    st = await window.__misBot((s) => s.stepType === 'shop' && !s.waiting, 600);
    out.atShop = st.stepType === 'shop';
    G.economy.set(5000);
    G.debug.advance(0.4, { render: false });
    const grants = () => G.economy.ledger(30).filter((r) => r.reason === 'ケンのおごり');
    out.noGrantRich = grants().length === 0;
    G.economy.set(0);
    G.debug.advance(0.4, { render: false });
    out.money = G.economy.money;
    out.grants = grants().length;
    out.ledgerLabel = grants().length ? grants()[0].label : '';
    G.economy.set(0);
    G.debug.advance(0.4, { render: false });
    out.once = grants().length === 1 && G.economy.money === 0;
    G.economy.set(out.money);
    out.buy = G.shops.buy('convenience_store', 'onigiri', {});
    G.debug.advance(0.4, { render: false });
    out.after = M.state().stepType;
    M.abort();
    G.debug.advance(0.2, { render: false });
    out.unignored = G.police.ignorePlayer === false;
    return out;
  });
  h.log('s01 no-jack / police / pocket money: ' + JSON.stringify(tj));
  h.assert(tj.started && tj.ignore && tj.atEnter && tj.blocked, 's01 runs with the police looking away; the 乗る step blocks carjacking');
  h.assert(tj.drv && tj.inReach && tj.target === null && tj.kenD > 3.6, 'a driven car in reach is no enterExit target on the s01 乗る step (Ken\'s car ' + tj.kenD + ' m)');
  h.assert(!tj.label || tj.label.visible === false || tj.label.label === '奪う', 'the enterExit button never reads 乗る for the driven car ' + JSON.stringify(tj.label));
  h.assert(tj.pill !== 'jack' && tj.pill !== 'passenger', 'no 奪う / 助手席 pill on the s01 乗る step (' + tj.pill + ')');
  h.assert(tj.direct && tj.notIn, 'buttons, a direct enterVehicle and a tap never put the player into the driven car');
  h.assert(tj.level === 0, 'crimes during s01 leave the wanted level at 0 (' + tj.level + ')');
  h.assert(tj.next === 'map', 'Ken\'s car still completes the 乗る step (' + tj.next + ')');
  h.assert(tj.atShop && tj.noGrantRich, 'shop step with ¥5,000: no pocket money');
  h.assert(tj.grants === 1 && tj.money >= 500 && tj.ledgerLabel === 'ケンのおごり' && tj.once, 'shop step at ¥0: Ken grants ¥' + tj.money + ' once (ledger ' + tj.ledgerLabel + ')');
  h.assert(tj.buy && tj.after !== 'shop', 'the pocket money buys an item and completes the shop step (' + tj.after + ')');
  h.assert(tj.unignored, 'aborting s01 restores the police');

  // ---- s01: checkpoint retries — one upright car at the checkpoint, run totals carried ----------------
  const cr = await h.evalG(async (G) => {
    const M = G.missions;
    const P = G.player;
    const near = (r) => {
      const c = P.vehicle ? P.vehicle.pos : P.pos;
      return G.vehicles.list.filter((v) => v && v.pos && Math.hypot(v.pos.x - c.x, v.pos.z - c.z) < r);
    };
    const out = { started: M.start('s01', { force: true, teleport: true }) };
    // the enter step reads as a sentence
    let st = await window.__misBot((s) => s.stepType === 'enter' && !s.waiting, 300);
    G.debug.advance(0.3, { render: false });
    out.enterText = M.state().objective;
    // drive the player's own car (like the starter car: not a mission vehicle) to the checkpoint
    st = await window.__misBot((s) => s.stepType === 'map', 300);
    if (P.vehicle) P.exitVehicle({ instant: true });
    const own = G.vehicles.spawn('compact', { pos: { x: P.pos.x + 3, y: P.pos.y + 0.5, z: P.pos.z + 3 }, yaw: 0, persistent: true });
    P.enterVehicle(own, 0, { instant: true, force: true });
    st = await window.__misBot((s) => s.checkpoint > 0 && s.step >= s.checkpoint && !s.waiting && G.player.vehicle, 400);
    out.cp = st.checkpoint;
    const car = P.vehicle;
    out.own = car === own;
    G.debug.advance(1, { render: false });
    // leave the car at the checkpoint, walk off, fail on foot
    P.exitVehicle({ instant: true });
    G.debug.teleport(P.pos.x + 40, P.pos.z + 25);
    G.debug.advance(0.5, { render: false });
    const e1 = M.run.elapsed;
    M.fail('スモークテスト');
    out.retry1 = M.retry(true);
    out.carried = M.state().elapsed >= e1 - 1e-6 && M.state().retries === 1;
    let cars = near(5);
    out.n1 = cars.length;
    out.inCar = !!P.vehicle && cars.includes(P.vehicle);
    out.reused = P.vehicle === car;
    const v = P.vehicle;
    const h0 = v ? v.health : 0;
    G.debug.advance(3, { render: false });
    // traffic may legitimately pass within 5 m by now: report it, but only an overlap (< 2.2 m) fails
    const others = v ? near(5).filter((u) => u !== v).map((u) => ({ d: +Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z).toFixed(1), v: +(u.speed || 0).toFixed(1), drv: !!u.driver })) : [];
    out.after3 = v ? { upright: !v.upsideDown, fire: !!v.onFire, wrecked: !!v.wrecked, dmg: Math.round(h0 - v.health), others, overlap: others.filter((o) => o.d < 2.2).length } : null;
    // second failure; a parked car left on the checkpoint pose is cleared before the restore
    const e2 = M.run.elapsed;
    P.exitVehicle({ instant: true });
    const snap = M.run.cpSnap;
    G.debug.teleport(P.pos.x + 40, P.pos.z - 30);
    M.fail('スモークテスト');
    const extra = G.vehicles.spawn('sedan', { pos: { x: snap.x + 0.6, y: snap.y + 0.5, z: snap.z + 0.4 }, yaw: snap.yaw });
    out.retry2 = M.retry(true);
    cars = near(5);
    out.n2 = cars.length;
    out.extraGone = !G.vehicles.list.includes(extra);
    out.retries = M.state().retries;
    // finish with the results screen on: totals + リトライ row
    M.results = true;
    let done = null;
    const off = G.events.on('mission:complete', (e) => (done = e));
    st = await window.__misBot((s) => !s.active, 900);
    if (typeof off === 'function') off();
    out.time = done ? done.time : -1;
    out.sumAttempts = e2;
    if (own && G.vehicles.list.includes(own) && P.vehicle !== own) G.vehicles.despawn(own);
    const host = document.querySelector('.mg-result-host');
    const txt = host ? host.textContent : '';
    out.retryRow = /リトライ\s*2/.test(txt);
    if (G.ui.activeDialog) G.ui.activeDialog.choose(0);
    M.results = false;
    return out;
  });
  h.log('checkpoint retries: ' + JSON.stringify(cr));
  h.assert(/ケンの車に乗ろう/.test(cr.enterText), 's01 enter step objective reads as a sentence (' + cr.enterText + ')');
  h.assert(cr.started && cr.cp > 0 && cr.retry1 && cr.n1 === 1 && cr.inCar, 'checkpoint retry: exactly one vehicle within 5 m, the player in it (' + cr.n1 + ')');
  h.assert(cr.own && cr.reused, 'checkpoint retry reuses the (non-mission) car the player sat in at the checkpoint');
  h.assert(cr.after3 && cr.after3.upright && !cr.after3.fire && !cr.after3.wrecked && cr.after3.dmg <= 0 && cr.after3.overlap === 0, 'the restored car is upright and undamaged after 3 s ' + JSON.stringify(cr.after3));
  h.assert(cr.retry2 && cr.n2 === 1 && cr.extraGone, 'a parked car on the checkpoint pose is cleared before the restore (' + cr.n2 + ')');
  h.assert(cr.carried && cr.retries === 2, 'run totals carry over checkpoint retries (retries ' + cr.retries + ')');
  h.assert(cr.time >= cr.sumAttempts && cr.retryRow, 'result: total time ' + cr.time.toFixed(1) + ' s >= attempts ' + cr.sumAttempts.toFixed(1) + ' s and リトライ 2 on the card');

  // ---- mission 2: abort from the pause row (danger confirm) ---------------------------------------------
  const ab = await h.evalG(async (G) => {
    const M = G.missions;
    const out = {};
    M.completed.delete('s02');
    M.results = true;
    out.started = M.start('s02', { force: true, teleport: true });
    await window.__misBot((s) => s.step >= 1 && !s.waiting, 200);
    const tracked = window.__misTracked();
    out.tracked = tracked.length;
    G.debug.advance(3.5, { render: false });
    out.objBefore = M.state().objective;
    G.menus.openPause();
    const row = document.querySelector('[data-act="mission_abort"]');
    out.row = !!row;
    out.danger = !!row && row.classList.contains('danger');
    out.rowText = row ? row.textContent : '';
    out.order = Array.from(document.querySelectorAll('.mg-ps-menu [data-act]')).map((n) => n.dataset.act).slice(0, 3).join(',');
    if (row) row.click();
    await new Promise((r) => setTimeout(r, 0));
    out.confirm = G.ui.panelOpen === 'confirm' && !!G.ui.activeDialog;
    out.stillRunning = !!M.run; // nothing happens before the confirm
    if (G.ui.activeDialog) G.ui.activeDialog.choose(0);
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    G.debug.advance(0.5, { render: false });
    out.run = !!M.run;
    out.active = M.active;
    out.noCard = G.ui.panelOpen !== 'result';
    out.panel = G.ui.panelOpen;
    out.pause = !!G.menus.pauseShown;
    out.left = window.__misLeft(tracked);
    out.obj = M.state().objective;
    const hudObj = document.querySelector('.mg-objective');
    out.hudObjHidden = !hudObj || hudObj.classList.contains('mg-hidden');
    out.avail = M.isAvailable('s02');
    // the giver offers it again
    const p = G.world.pois.find((q) => q.type === 'mission_giver' && q.data && q.data.npc === 'racer');
    G.debug.teleport(p.x + Math.sin(p.yaw || 0) * 8, p.z + Math.cos(p.yaw || 0) * 8);
    G.debug.advance(3, { render: false });
    out.giver = M.state().givers.racer;
    // the row hides again without a mission
    G.menus.openPause();
    out.rowGone = !document.querySelector('[data-act="mission_abort"]');
    G.menus.closePause();
    M.results = false;
    M.completed.add('s02');
    return out;
  });
  h.log('abort: ' + JSON.stringify(ab));
  h.assert(ab.started && ab.row && /ミッションを中断/.test(ab.rowText) && /ストリートデビュー/.test(ab.rowText), 'pause menu shows 「ミッションを中断」 with the mission name (' + ab.rowText + ')');
  h.assert(ab.order.startsWith('resume,mission_abort'), 'the row sits right after 再開 (' + ab.order + ')');
  h.assert(ab.danger, 'the abort row uses the danger (coral) pause-row style');
  h.assert(ab.confirm && ab.stillRunning, 'the row asks with a confirm dialog first');
  h.assert(!ab.run && ab.active === null && ab.noCard && !ab.pause && ab.panel !== 'result', 'confirmed: the mission ends without a fail card and the pause menu closes (' + ab.panel + ')');
  h.assert(ab.tracked > 0 && ab.left === 0 && ab.obj === '' && ab.hudObjHidden, 'abort removes the mission entities and the objective (' + ab.left + ' of ' + ab.tracked + ' left)');
  h.assert(ab.avail && ab.giver && ab.giver.mission === 's02', 'the giver offers mission 2 again ' + JSON.stringify(ab.giver));
  h.assert(ab.rowGone, 'the abort row is hidden while no mission runs');

  // ---- jobs: taxi, firefighter, courier flight ----------------------------------------------------------
  for (const id of ['taxi', 'fire', 'courier']) {
    const r = await h.evalG(async (G, id) => {
      const M = G.missions;
      const ev = window.__misEv;
      const e0 = Object.assign({}, ev);
      const d = M.jobs.depotOf(id);
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      if (d) G.debug.teleport(d.x + 4, d.z + 4);
      const money0 = G.economy.money;
      const out = { started: M.startJob(id, { spawn: true }) };
      out.refuseMission = M.start('s02') === false;
      let st = await window.__misBot((s) => s.job && s.job.tasks >= 1, 500);
      out.t1 = st.job ? st.job.tasks : -1;
      // fail the next task on purpose (time out) → streak reset, shift continues
      st = await window.__misBot((s) => s.job && !(s.job.gap > 0) && s.step >= 0 && M.run && M.run.ob, 100);
      const r = M.run;
      if (r) r.stepLimit = r.stepTime + 0.05;
      G.debug.advance(0.5, { render: false });
      st = M.state();
      out.fails = st.job ? st.job.fails : -1;
      out.streak = st.job ? st.job.streak : -1;
      st = await window.__misBot((s) => s.job && s.job.tasks >= 2, 500);
      out.t2 = st.job ? st.job.tasks : -1;
      out.earned = st.job ? st.job.earned : 0;
      const tracked = window.__misTracked();
      out.end = M.endJob('abort');
      out.left = window.__misLeft(tracked);
      out.work = M.work;
      out.money = G.economy.money - money0;
      out.ev = { s: ev.wstart - e0.wstart, t: ev.wtask - e0.wtask, e: ev.wend - e0.wend };
      out.stats = M.jobs.stats(id);
      return out;
    }, id);
    h.log('job ' + id + ': tasks ' + r.t2 + ', fails ' + r.fails + ', earned ¥' + r.earned + ', events ' + JSON.stringify(r.ev));
    h.assert(r.started && r.refuseMission, id + ' shift starts (and blocks missions)');
    h.assert(r.t1 >= 1 && r.t2 >= 2 && r.earned > 0 && r.money >= r.earned, id + ' tasks complete with pay (' + r.t2 + ', ¥' + r.earned + ')');
    h.assert(r.fails === 1 && r.streak === 0, id + ' failed task resets the combo and the shift goes on (' + r.fails + ', ' + r.streak + ')');
    h.assert(r.end && r.work === null && r.left === 0, id + ' shift end cleans up (' + r.left + ' left)');
    h.assert(r.ev.s === 1 && r.ev.t >= 3 && r.ev.e === 1 && r.stats.tasks >= 2, id + ' work:* events + career stats');
  }

  // ---- offer chip on entering a job vehicle --------------------------------------------------------------
  const chip = await h.evalG((G) => {
    const P = G.player;
    if (P.vehicle) P.exitVehicle({ instant: true });
    const v = G.vehicles.spawn('ambulance', { pos: { x: P.pos.x + 4, y: P.pos.y + 0.5, z: P.pos.z + 4 }, yaw: 0 });
    P.enterVehicle(v, 0, { instant: true, force: true });
    G.debug.advance(0.2, { render: false });
    const node = document.querySelector('.mis-jobchip.on');
    const out = { shown: !!node && /救急搬送/.test(node.textContent), forVeh: G.missions.jobs.forVehicle('taxi') };
    if (node) node.click();
    out.started = !!G.missions.work && G.missions.work.def.id === 'ambulance';
    G.missions.endJob('abort');
    P.exitVehicle({ instant: true });
    G.vehicles.despawn(v);
    return out;
  });
  h.assert(chip.shown && chip.started && chip.forVeh === 'taxi', 'job vehicle shows 「仕事を始める」 and the chip starts the shift');

  // ---- save / load mid-arc -------------------------------------------------------------------------------
  const sl = await h.evalG(async (G) => {
    const M = G.missions;
    const out = {};
    M.flags.testFlag = 7;
    const snap = G.save.collect();
    const before = { done: Array.from(M.completed).sort().join(), best: JSON.stringify(M.best('s05')), jobs: M.jobs.stats('taxi').tasks };
    G.debug.resetState();
    out.cleared = M.completed.size === 0 && M.jobs.stats('taxi').tasks === 0;
    G.save.apply(snap);
    const after = { done: Array.from(M.completed).sort().join(), best: JSON.stringify(M.best('s05')), jobs: M.jobs.stats('taxi').tasks };
    out.same = JSON.stringify(before) === JSON.stringify(after);
    out.flag = M.flags.testFlag === 7 && M.flags.ending === 'B';
    out.before = before;
    out.after = after;
    // a mission started after load still works (mid-arc)
    out.avail = M.available().map((d) => d.id).join(',');
    return out;
  });
  h.assert(sl.cleared && sl.same && sl.flag, 'save / load round-trip of progress, medals, flags and job stats ' + JSON.stringify(sl.after));

  // ---- phone app + givers ----------------------------------------------------------------------------------
  const app = await h.evalG(async (G) => {
    const out = {};
    G.phone.open('missions');
    G.debug.advance(0.3);
    const root = document.querySelector('.mg-phone-host') || document.body;
    const txt = root.textContent || '';
    out.story = (txt.match(/第\d+話/g) || []).length;
    out.tabs = ['ストーリー', '仕事', '記録'].every((t) => txt.includes(t));
    const tabEls = Array.from(document.querySelectorAll('.mg-phone-host .mg-tabs > *')).filter((n) => n.textContent.includes('仕事'));
    if (tabEls[0]) tabEls[0].click();
    G.debug.advance(0.2);
    const t2 = (document.querySelector('.mg-phone-host') || document.body).textContent;
    out.jobs = ['タクシー', '消防', '空の宅配便', '漁船', '畑仕事'].every((n) => t2.includes(n));
    G.phone.close();
    // a giver stands at its POI when the player is near and a mission is available
    const M = G.missions;
    M.completed.delete('s07');
    M.completed.delete('s14');
    const p = G.world.pois.find((q) => q.type === 'mission_giver' && q.data && q.data.npc === 'racer');
    G.debug.teleport(p.x + Math.sin(p.yaw || 0) * 8, p.z + Math.cos(p.yaw || 0) * 8);
    G.debug.advance(3, { render: false });
    const gs = M.state().givers;
    out.giver = gs.racer;
    out.blip = !!(G.ui.minimap.getBlip && G.ui.minimap.getBlip('misg_racer'));
    const n = G.npcs.list.find((x) => x.missionGiver === 'racer');
    out.prompt = false;
    if (n) {
      const m = Array.from(G.entities.byType('marker')).find((e) => e && e.getInteractions && e.name === 'ミサキ');
      const it = m ? m.getInteractions(G.player) : [];
      out.prompt = it.length === 1 && /話を聞く/.test(it[0].label) && it[0].label.includes(M.get('s07').name);
    }
    return out;
  });
  h.assert(app.story >= 14 && app.tabs && app.jobs, 'ミッション app lists 14 chapters, tabs and jobs (' + app.story + ')');
  h.assert(app.giver && app.giver.mission === 's07' && app.giver.spawned && app.blip && app.prompt, 'giver NPC + blip + 「話を聞く」 at the racer POI ' + JSON.stringify(app.giver));

  // ---- news ------------------------------------------------------------------------------------------------
  const nw = await h.evalG(async (G) => {
    const N = G.news;
    const out = {};
    G.debug.resetState();
    N.clear();
    // The rate limiter is shared by every automatic headline. Unrelated world reactions (a wreck
    // left by a mission, a fire, a stock swing, the ambient drip …) are kept out of the measured
    // window, and headlines other modules post directly (N.post bypasses the limiter by design:
    // ambulance / fire brigade bulletins) are not counted — only automatic entries are.
    const MINE = { explosion: 1, explosions: 1, chase: 1, escape: 1, weather_rain: 1, weather_clear: 1 };
    const auto0 = N.auto;
    out.dropped = [];
    N.auto = function (kind, data, force) {
      if (!MINE[kind]) {
        out.dropped.push(kind);
        return null;
      }
      return auto0.call(this, kind, data, force);
    };
    const autos = () => N.feed.filter((e) => e.auto);
    const P = G.player.pos;
    try {
      for (let i = 0; i < 3; i++) G.events.emit('explosion', { pos: { x: P.x, y: P.y, z: P.z }, radius: 4 });
      G.debug.advance(5, { render: false });
      const boom = autos();
      out.boom = boom.length === 1 && boom[0].category === 'crime';
      // rate limit: a second automatic headline within the gap is dropped
      G.police.setLevel(3);
      G.debug.advance(0.2, { render: false });
      out.limited = autos().length === 1 && N.state().gap > 0;
      G.police.reset();
      G.debug.advance(60, { render: false });
      const n1 = autos().length;
      G.police.setLevel(3);
      G.debug.advance(0.2, { render: false });
      const chase = autos();
      out.chase = chase.length === n1 + 1 && chase[0].category === 'crime' && chase[0].text !== chase[chase.length - 1].text;
      G.police.reset();
      G.debug.advance(25, { render: false });
      G.debug.setWeather('rain');
      G.debug.advance(1, { render: false });
      out.weather = autos().some((e) => e.category === 'weather');
      G.debug.setWeather('clear');
    } finally {
      N.auto = auto0;
    }
    // story headline bypasses the limit
    const n0 = N.feed.length;
    G.events.emit('mission:complete', { mission: G.missions.get('s05'), medal: 3, time: 100, replay: false });
    out.story = N.feed.length === n0 + 1 && /メロン|コンテナ/.test(N.feed[0].text);
    out.sample = N.feed.slice(0, 4).map((e) => e.text);
    out.cats = N.feed.map((e) => e.category).join(',');
    // radio bulletin while driving
    const v = G.vehicles.spawn('compact', { pos: { x: P.x + 4, y: P.y + 0.5, z: P.z + 4 }, yaw: 0 });
    G.player.enterVehicle(v, 0, { instant: true, force: true });
    let sub = null;
    const off = G.events.on('ui:subtitle', (e) => (sub = e));
    const orig = G.ui.subtitle;
    let said = '';
    G.ui.subtitle = function (t, o) {
      if (o && o.speaker === 'ムゲンFM ニュース') said = t;
      return orig.apply(this, arguments);
    };
    N.trigger('heist', {});
    G.ui.subtitle = orig;
    if (off) off();
    out.radio = said.length > 0;
    G.player.exitVehicle({ instant: true });
    G.vehicles.despawn(v);
    out.unread = N.unread > 0;
    return out;
  });
  h.log('news: ' + nw.sample.join(' / ') + (nw.dropped.length ? '  (unrelated automatic kinds kept out: ' + nw.dropped.join(',') + ')' : ''));
  h.assert(nw.boom && nw.limited && nw.chase, 'news reacts to explosions / chases with rate limiting ' + JSON.stringify([nw.boom, nw.limited, nw.chase, nw.cats]));
  h.assert(nw.weather && nw.story && nw.radio && nw.unread, 'news: weather, story headlines, radio bulletin, unread count ' + JSON.stringify([nw.weather, nw.story, nw.radio, nw.unread]));

  const ev = await h.evalG(() => window.__misEv);
  h.assert(ev.start >= 9 && ev.complete >= 5 && ev.fail >= 4 && ev.step >= 30 && ev.avail >= 2 && ev.news >= 4, 'mission / news events ' + JSON.stringify(ev));
  await h.evalG((G) => {
    G.debug.resetState();
    G.missions.results = true;
  });
};
