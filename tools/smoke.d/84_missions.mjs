// Missions (G.missions / G.news; src/gameplay/missions.js, mis_*.js, content/*.js, news.js):
// the 14-mission story is well formed; four representative missions (opening tutorial, stealth
// heist, heli magnet rescue, finale with ending choice) start → reach a checkpoint → fail →
// retry from the checkpoint → are completed by the debug bot (real step logic), and every entity
// a mission spawned is gone afterwards; three jobs (taxi, firefighter, courier flight) run tasks
// with pay / combo, survive a failed task and clean up when the shift ends; a mid-arc save / load
// round-trip; the ミッション phone app lists story / jobs / records; givers appear at their POI;
// news headlines are generated on triggers and rate limited.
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
    if (G.ui.activeDialog) G.ui.activeDialog.choose(0);
    M.results = false;
    return out;
  });
  h.assert(base.replayRefused && rep.replay && rep.replayMoney > 0 && rep.resultShown, 'replay of a completed mission pays a reduced reward and shows the results screen ' + JSON.stringify(rep));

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
