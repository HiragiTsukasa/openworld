// Activities + world events (G.activities / G.worldEvents; src/gameplay/activities.js, act_*.js,
// worldevents.js, we_*.js): the registry holds every activity family; a street race against
// three AI racers counts down, the debug bot drives the checkpoints and it finishes with a place,
// standings and a record; a stunt jump launches into slow motion and lands with a score; a 招き猫
// collectible is picked up (counter, event) and survives a save / load round-trip; the fishing
// loop casts, gets a bite, reels and lands a fish; every world event can be forced to start and
// stopped cleanly (nothing persistent left behind); the director honours its gap / rate limits and
// picks a context-fitting event; district memory reacts to rampage heat.
//
// Places come from activity definitions and POIs (the bot teleports), never hard-coded coordinates.

export const timeout = 480;

export default async (page, h) => {
  const base = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.seedRandom(85);
    G.debug.setTime(15);
    if (G.debug.setWeather) G.debug.setWeather('clear');
    G.activities.results = false;
    const ev = { start: 0, stop: 0, race: 0, jump: [], collect: 0, fish: [], record: 0, weStart: 0, weEnd: 0 };
    window.__actEv = ev;
    G.events.on('activity:start', () => ev.start++);
    G.events.on('activity:stop', (e) => {
      ev.stop++;
      ev.lastStop = (e.activity && e.activity.id) + ':' + JSON.stringify(e.result);
    });
    G.events.on('activity:race', (e) => (ev.race = e));
    G.events.on('activity:jump', (e) => ev.jump.push(e.phase + (e.phase === 'land' ? ':' + Math.round(e.score) : '')));
    G.events.on('activity:collect', () => ev.collect++);
    G.events.on('activity:fish', (e) => {
      ev.fish.push(e.species + ':' + e.weight);
      if (e.value > 0) ev.fishKept = (ev.fishKept || 0) + 1;
    });
    G.events.on('activity:record', () => ev.record++);
    G.events.on('worldevent:start', () => ev.weStart++);
    G.events.on('worldevent:stop', () => ev.weEnd++);
    const cats = {};
    for (const c of ['race', 'mini']) cats[c] = G.debug.actList(c).length;
    const ids = G.debug.actList();
    const has = (p) => ids.some((i) => i.startsWith(p));
    return { cats, n: ids.length, stunts: G.activities.parts.stunts.jumps.length, cats100: G.activities.parts.collect.total(), fam: ['fish_', 'rmp_', 'bj_', 'dive_', 'bounty', 'dance_', 'arm_', 'boat_', 'air_'].filter((p) => !has(p)), we: G.debug.weList() };
  });
  h.log('activities: ' + base.n + ' ' + JSON.stringify(base.cats) + ', world events: ' + base.we.length);
  h.assert(base.cats.race >= 6 && base.cats.mini >= 8 && base.n >= 30 && base.stunts >= 10 && base.cats100 === 100, 'activity registry is populated ' + JSON.stringify(base.cats));
  h.assert(base.fam.length === 0, 'every activity family has definitions (missing: ' + base.fam.join(',') + ')');
  h.assert(base.we.length >= 22, 'world event catalogue (' + base.we.length + ')');

  // ---- street race vs 3 AI racers -------------------------------------------------------------------
  const r0 = await h.evalG((G) => {
    const A = G.activities;
    const id = G.debug.actList('race').find((i) => /sprint|circuit/.test(A.get(i).rtype));
    const d = A.get(id);
    // world start points are off in test mode; switched on they show near the start
    const off = A.state().shown === 0;
    A.spots = true;
    G.debug.teleport(d.spot.x, d.spot.z);
    G.debug.advance(1.5);
    const shown = A.state().shown;
    A.spots = false;
    const ok = G.debug.actStart(id, { mode: 'race', tier: 0, bet: 0 });
    const st = A.state();
    const riv = A.session.data.rivals;
    window.__rivStart = riv.map((r) => (r.vehicle ? { x: r.vehicle.pos.x, z: r.vehicle.pos.z } : { x: r.vx, z: r.vz }));
    return { id, ok, off, shown, phase: st.data && st.data.phase, rivals: riv.length, inVeh: !!G.player.vehicle };
  });
  h.assert(r0.off && r0.shown >= 1, 'activity start points appear near the player when enabled ' + JSON.stringify(r0));
  h.assert(r0.ok && r0.phase === 'count' && r0.rivals === 3 && r0.inVeh, 'race starts with a countdown, the player in a car and 3 AI racers ' + JSON.stringify(r0));
  await h.advance(4);
  const r1 = await h.evalG(async (G) => {
    const A = G.activities;
    const out = { phase: A.state().data.phase };
    G.debug.advance(3);
    const riv = A.session.data.rivals;
    out.moved = riv.filter((r, i) => {
      const p = r.vehicle ? r.vehicle.pos : { x: r.vx, z: r.vz };
      const s = window.__rivStart[i];
      return Math.hypot(p.x - s.x, p.z - s.z) > 10;
    }).length;
    out.placeMid = A.state().data.place;
    let guard = 0;
    while (A.active && guard++ < 400) {
      G.debug.actBot();
      G.debug.advance(0.35);
    }
    out.guard = guard;
    out.active = A.active;
    out.ev = window.__actEv.race;
    out.rec = A.record(window.__actEv.race && window.__actEv.race.id);
    out.persist = G.vehicles.list.filter((v) => v.persistent && v !== G.player.vehicle).length;
    out.errs = G.debug.errors.slice(-2);
    return out;
  });
  h.log('race: ' + JSON.stringify(r1).slice(0, 300));
  h.assert(r1.phase === 'race' && r1.moved >= 2 && r1.placeMid >= 1 && r1.placeMid <= 4, 'after GO the AI racers drive and live positions update ' + JSON.stringify([r1.phase, r1.moved, r1.placeMid]));
  h.assert(!r1.active && r1.ev && r1.ev.place >= 1 && r1.ev.place <= 4 && r1.ev.time > 0, 'race completes with a finishing place and time ' + JSON.stringify(r1.ev));
  h.assert(r1.rec && r1.rec.count >= 1 && Number.isFinite(r1.rec.best), 'race record saved ' + JSON.stringify(r1.rec));

  // ---- stunt jump -----------------------------------------------------------------------------------
  const j0 = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.seedRandom(7);
    G.debug.setTime(16);
    const S = G.activities.parts.stunts;
    // a ramp on level ground (some POI jumps launch off hillsides)
    const hAt = (x, z) => G.world.heightAt(x, z);
    const flat = (q) => Math.abs(hAt(q.lipX + q.fx * 30, q.lipZ + q.fz * 30) - hAt(q.lipX - q.fx * 30, q.lipZ - q.fz * 30)) < 3;
    const j = S.jumps.find(flat) || S.jumps[0];
    const x = j.lipX - j.fx * 30;
    const z = j.lipZ - j.fz * 30;
    G.debug.teleport(x, z);
    const v = G.debug.spawnVehicle('sports', { pos: { x, y: NaN, z }, yaw: j.yaw });
    G.debug.enterVehicle(v);
    G.debug.advance(0.5);
    S.botJump(S.jumps.indexOf(j), 28);
    window.__actEv.jump.length = 0;
    return { n: S.jumps.length };
  });
  let slow = false;
  for (let i = 0; i < 8 && !slow; i++) {
    await h.advance(0.15);
    slow = await h.evalG((G) => G.time.scale < 0.9 || !!(G.activities.parts.stunts.state().jump));
  }
  let jl = null;
  for (let i = 0; i < 24 && !jl; i++) {
    await h.advance(0.5);
    jl = await h.evalG((G) => (window.__actEv.jump.find((e) => e.startsWith('land')) ? { ev: window.__actEv.jump.slice(), scale: G.time.scale } : null));
  }
  h.log('stunt: ' + JSON.stringify(jl));
  h.assert(j0.n >= 10 && slow, 'stunt jump launches into slow motion (' + j0.n + ' jumps)');
  h.assert(jl && jl.ev[0] === 'launch' && /land:\d+/.test(jl.ev[1]) && Number(jl.ev[1].split(':')[1]) > 0, 'stunt jump lands with a score ' + JSON.stringify(jl));
  const combo = await h.evalG((G) => {
    const S = G.activities.parts.stunts;
    S.trick('ドリフト', '2.1秒', 300);
    S.trick('ニアミス', '+200', 200);
    const st = S.state();
    return { on: st.combo, pts: st.pts, mult: st.mult };
  });
  h.assert(combo.pts >= 500 && combo.mult > 1, 'free-form stunt combo chains tricks with a multiplier ' + JSON.stringify(combo));

  // ---- 招き猫 collectible + save ------------------------------------------------------------------
  const col = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.setTime(12);
    const C = G.activities.parts.collect;
    const before = C.found.size;
    const total = C.total();
    const c = C.botNext();
    G.debug.advance(0.5);
    const tgt = C.cats.find((q) => q.i === c.i);
    G.debug.teleport(tgt.x + 0.4, tgt.z);
    G.debug.advance(1);
    const after = C.found.size;
    const snap = G.save.collect();
    G.debug.resetState();
    const cleared = C.found.size;
    G.save.apply(snap);
    return { total, before, after, cleared, restored: C.found.size, has: C.found.has(c.i), ev: window.__actEv.collect, app: G.activities.appItems('collect').length };
  });
  h.assert(col.total === 100 && col.after === col.before + 1 && col.ev >= 1, 'collectible pickup counts up ' + JSON.stringify(col));
  h.assert(col.cleared === 0 && col.restored === col.after && col.has && col.app > 0, 'collectibles survive a save / load round-trip and show in the app ' + JSON.stringify(col));

  // ---- fishing hint lifetime: tied to the session ({context: 'act_fish', while}) ----------------------
  const fh = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.setTime(7);
    const A = G.activities;
    const U = G.ui;
    const id = G.debug.actList('mini').find((i) => i.startsWith('fish_'));
    const d = A.get(id);
    G.debug.teleport(d.spot.x, d.spot.z);
    G.debug.advance(0.5);
    const fishHint = () => {
      const c = U.currentHint();
      return { shown: !!c && c.context === 'act_fish', queued: U.queuedHints().some((q) => q.context === 'act_fish') };
    };
    // A) another card is up: the fishing hint queues, and is dropped (not remembered) when fishing ends
    U.clearHints();
    U.hintCard('ほかのヒント (テスト)', { duration: 30 });
    G.debug.actStart(id);
    G.debug.advance(0.2);
    const a1 = fishHint();
    G.debug.actStop({});
    G.debug.advance(0.3);
    const a2 = fishHint();
    U.clearHints();
    G.debug.advance(0.3);
    // B) shown at once this time (it was never seen), clear of the fishing panel, removed on stop
    G.debug.actStart(id);
    G.debug.advance(0.2);
    const b1 = fishHint();
    const hc = document.querySelector('.mg-hintcard');
    const fp = document.querySelector('.fsh.on');
    let overlap = null;
    if (hc && fp) {
      const x = hc.getBoundingClientRect();
      const y = fp.getBoundingClientRect();
      overlap = x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom;
    }
    G.debug.actStop({});
    G.debug.advance(0.3);
    const b2 = fishHint();
    return { a1, a2, b1, b2, overlap, card: !!document.querySelector('.mg-hintcard') };
  });
  h.log('fishing hint: ' + JSON.stringify(fh));
  h.assert(fh.a1.queued && !fh.a2.queued && !fh.a2.shown, 'a queued fishing hint is dropped when fishing ends ' + JSON.stringify(fh));
  h.assert(fh.b1.shown && fh.overlap === false, 'the fishing hint shows next time (not marked seen when dropped) and clear of the fishing panel ' + JSON.stringify(fh));
  h.assert(!fh.b2.shown && !fh.b2.queued, 'a visible fishing hint is removed when fishing ends ' + JSON.stringify(fh));

  // ---- fishing loop ---------------------------------------------------------------------------------
  const fi = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.seedRandom(11);
    G.debug.setTime(7);
    const A = G.activities;
    const id = G.debug.actList('mini').find((i) => i.startsWith('fish_'));
    const d = A.get(id);
    G.debug.teleport(d.spot.x, d.spot.z);
    G.debug.advance(0.5);
    const ok = G.debug.actStart(id);
    const phases = new Set();
    for (let i = 0; i < 80 && A.active; i++) {
      const st = A.state().data;
      phases.add(st.phase);
      if (window.__actEv.fishKept >= 1 || st.catches >= 4) break; // junk (a boot …) does not count
      G.debug.actBot();
      G.debug.advance(0.4);
    }
    const st = A.state().data;
    G.debug.actStop({});
    G.debug.advance(0.3);
    return { id, ok, phases: [...phases].join(','), catches: st && st.catches, fish: window.__actEv.fish.slice(), inv: G.inventory.snapshot ? JSON.stringify(G.inventory.snapshot()).includes('fish_') : true, cam: G.cameraRig.mode, ctl: G.player.controlEnabled, stop: window.__actEv.lastStop, p: G.player.vehicle ? 'veh' : 'foot' };
  });
  h.log('fishing: ' + JSON.stringify(fi));
  h.assert(fi.ok && /ready/.test(fi.phases) && /wait|fly/.test(fi.phases) && /reel/.test(fi.phases), 'fishing loop: cast → wait → bite → reel (' + fi.phases + ')');
  h.assert(fi.catches >= 1 && fi.fish.length >= 1 && fi.inv, 'a fish is landed and kept ' + JSON.stringify(fi.fish));
  h.assert(fi.cam !== 'free' && fi.ctl, 'fishing ends with the camera and controls restored');

  // ---- base jump: one real launch, free fall, chute at 1.0 s, the run ends on its own (no teleport);
  // やめる during the fall ends it and gives the foot controls back ------------------------------------
  const bj = await h.evalG((G) => {
    G.debug.resetState();
    G.activities.results = false;
    const A = G.activities;
    const P = G.player;
    const id = G.debug.actList().find((i) => i.startsWith('bj_'));
    if (!id) return { none: true };
    const def = A.get(id);
    const lab = () => {
      const l = G.input.getActionLabel ? G.input.getActionLabel('enterExit') : null;
      return l && l.visible !== false ? l.label : null;
    };
    const run = (quitAt) => {
      G.debug.teleport(def.spot.x, def.spot.z);
      G.debug.settle(30000);
      G.debug.advance(0.3, { render: false });
      window.__actEv.lastStop = '';
      const o = { ok: !!G.debug.actStart(id), teleports: 0, chuteAt: -1, launches: 0, retries: 0, frozen: P.controlEnabled === false };
      G.debug.advance(0.5, { render: false });
      o.ready = A.session ? A.session.data.phase : null;
      o.readyCam = G.cameraRig.mode;
      o.readyQuit = lab();
      let lt = -1;
      let pressed = false;
      let lx = P.pos.x;
      let ly = P.pos.y;
      let lz = P.pos.z;
      for (let i = 0; i < 2400 && A.active; i++) {
        const dd = A.session.data;
        o.launches = dd.launches;
        o.retries = dd.retries;
        if (dd.launches >= 1 && lt < 0) lt = 0;
        if (lt >= 0) lt += 0.05;
        if (quitAt > 0 && lt >= quitAt) {
          o.fallQuit = lab();
          o.quitState = P.state;
          G.input.simulate({ buttons: { enterExit: true } });
          G.debug.advance(0.1, { render: false });
          G.input.simulate(null);
          G.debug.advance(0.1, { render: false });
          break;
        }
        if (quitAt < 0 && !pressed && lt >= 1.0) {
          pressed = true;
          o.pressAir = +(P.pos.y - dd.J.y).toFixed(1);
          G.input.simulate({ buttons: { jump: true } });
          G.debug.advance(0.1, { render: false });
          G.input.simulate(null);
        } else G.debug.advance(0.05, { render: false });
        const jmp = Math.hypot(P.pos.x - lx, P.pos.y - ly, P.pos.z - lz);
        if (lt > 0.2 && jmp > 6) o.teleports++;
        lx = P.pos.x;
        ly = P.pos.y;
        lz = P.pos.z;
        if (P.state === 'parachute' && o.chuteAt < 0) o.chuteAt = +lt.toFixed(2);
      }
      o.t = +(lt).toFixed(1);
      o.active = !!A.active;
      o.stop = window.__actEv.lastStop;
      o.state = P.state;
      o.ctl = P.controlEnabled !== false;
      o.cam = G.cameraRig.mode;
      o.exitLabel = lab();
      return o;
    };
    const fall = run(-1);
    const quit = run(1.4);
    try {
      G.debug.actStop({});
    } catch (e) {}
    return { id, fall, quit };
  });
  const bf = bj.fall || {};
  const bq = bj.quit || {};
  h.log('basejump', JSON.stringify(bj).slice(0, 900));
  h.assert(!bj.none && bf.ok && bf.ready === 'ready' && bf.readyCam === 'free' && bf.frozen && bf.readyQuit === 'やめる', 'base jump starts frozen on the edge with a staged camera and やめる ' + JSON.stringify(bf).slice(0, 300));
  h.assert(bf.launches === 1 && bf.retries === 0 && bf.teleports === 0 && bf.chuteAt >= 0.95 && bf.chuteAt <= 1.4, 'base jump: one launch, chute pressed 1.0 s after it opens, no teleport ' + JSON.stringify(bf));
  h.assert(!bf.active && /^bj_/.test(bf.stop) && !/failed|時間切れ/.test(bf.stop), 'base jump ends on its own after the descent (result, not a timeout) ' + JSON.stringify([bf.stop, bf.t, bf.state]));
  h.assert(bq.launches === 1 && bq.fallQuit === 'やめる' && !bq.active && /quit/.test(bq.stop) && bq.ctl && bq.cam !== 'free' && bq.exitLabel !== 'やめる', 'base jump: やめる in the fall ends it and restores the foot HUD ' + JSON.stringify(bq));

  // ---- every world event starts and stops cleanly ------------------------------------------------------
  const WHERE = { whale: 'pier', beach_fireworks: 'pier', treasure_rumour: 'pier', festival: 'shrine', forest_fire: 'viewpoint', ufo_sighting: 'farm' };
  const NIGHT = { festival: 20.5, beach_fireworks: 20.5, meteor_shower: 22, ufo_sighting: 23, meteor_strike: 21.5, power_cut: 21, drunk_driver: 22, street_race: 21 };
  const bad = [];
  for (const id of base.we.filter((i) => !i.startsWith('smoke'))) {
    const r = await h.evalG((G, a) => {
      const [id, where, hr] = a;
      G.debug.resetState();
      G.debug.noSecrets = true; // the secret UFO (vspecial) streams in at night near farms
      G.debug.seedRandom(31);
      G.debug.setTime(hr || 13);
      const p = G.world.pois.find((q) => q.type === (where || 'bus_stop')) || G.world.pois[0];
      G.debug.teleport(p.x + 6, p.z + 6);
      G.debug.advance(1);
      if (id === 'street_race') {
        const v = G.debug.spawnVehicle('sports', { pos: { x: G.player.pos.x + 3, y: NaN, z: G.player.pos.z }, yaw: 0 });
        G.debug.enterVehicle(v);
        G.debug.advance(0.3);
      }
      const persist = () => ({ npc: G.npcs.list.filter((n) => n.persistent).length, veh: G.vehicles.list.filter((v) => v.persistent && v !== G.player.vehicle).length, sc: G.scene ? G.scene.children.filter((o) => o.userData && o.userData.actSession).length : 0 });
      const b = persist();
      const vb = new Set(G.vehicles.list);
      const e0 = G.debug.errors.length;
      const ev = G.debug.weTrigger(id);
      G.debug.advance(1.5);
      const active = !!G.worldEvents.isActive(id) || (ev && ev.ended);
      for (let i = 0; i < 3; i++) {
        G.debug.weBot(id);
        G.debug.advance(0.8);
      }
      G.debug.weStop();
      G.debug.advance(0.8);
      if (G.police.reset) G.police.reset();
      G.debug.advance(0.3);
      const a2 = persist();
      const vnew = G.vehicles.list.filter((v) => !vb.has(v) && v.persistent && v !== G.player.vehicle).map((v) => (v.def && v.def.id) + ':' + Object.keys(v).filter((k) => /^_|owner|special|site|park/.test(k) && v[k]).join('/'));
      return { id, vnew, ok: !!ev, active, left: G.worldEvents.active.length, npc: a2.npc - b.npc, veh: a2.veh - b.veh, sc: a2.sc - b.sc, errs: G.debug.errors.slice(e0).map((e) => String(e.message || e).slice(0, 80)) };
    }, [id, WHERE[id], NIGHT[id]]);
    if (!r.ok || !r.active || r.left || r.npc > 0 || r.veh > 0 || r.sc > 0 || r.errs.length) bad.push(r);
  }
  await h.evalG((G) => {
    G.debug.noSecrets = false;
  });
  h.log('world events checked: ' + base.we.length + (bad.length ? ' bad: ' + JSON.stringify(bad).slice(0, 600) : ''));
  h.assert(bad.length === 0, 'every world event starts, runs its bot and despawns cleanly ' + JSON.stringify(bad).slice(0, 400));

  // ---- director rate limits + memory -------------------------------------------------------------------
  const dr = await h.evalG((G) => {
    G.debug.resetState();
    G.debug.setTime(13);
    const p = G.world.pois.find((q) => q.type === 'bus_stop');
    G.debug.teleport(p.x + 6, p.z + 6);
    G.debug.advance(0.5);
    const W = G.worldEvents;
    const D = W.director;
    const out = { testOff: D.enabled === false };
    D.enabled = true;
    D.lastStart = W.clock;
    out.gapBlocked = W.look() === null;
    D.lastStart = -1e9;
    D.starts.length = 0;
    for (let i = 0; i < D.perTen; i++) D.starts.push(W.clock);
    out.rateBlocked = W.look() === null;
    D.starts.length = 0;
    D.chance = 1;
    out.cands = W.candidates().length;
    out.night = W.candidates().includes('meteor_shower');
    const s = W.look();
    out.started = s ? s.id || s : null;
    out.second = W.look();
    out.hist = D.history.length;
    W.stopAll();
    D.chance = 0.55;
    D.enabled = false;
    // district memory: rampage heat → boarded windows / police post; heroics → discount
    const M = W.memory;
    out.memOff = M.enabled === false;
    M.enabled = true;
    const pos = G.player.pos;
    const h0 = M.heat(pos);
    G.events.emit('activity:rampage', { district: null, pos: { x: pos.x, y: pos.y, z: pos.z }, kills: 20, ok: true });
    G.debug.advance(3);
    out.heat = [h0, Math.round(M.heat(pos) * 100) / 100];
    out.mem = M.stats();
    M.addHero(pos, 0.6, 'test');
    out.disc = M.discountAt(pos);
    out.errs = G.debug.errors.slice(-2);
    G.debug.resetState();
    G.debug.advance(2.2);
    out.reset = M.stats();
    M.enabled = false;
    return out;
  });
  h.log('director: ' + JSON.stringify(dr));
  h.assert(dr.testOff && dr.memOff && dr.gapBlocked && dr.rateBlocked, 'director / district memory are off in test mode and honours its gap / per-10-minute limits');
  h.assert(dr.cands > 0 && dr.started && dr.second === null && dr.hist >= 1, 'director picks a context-fitting event, then waits ' + JSON.stringify([dr.cands, dr.started, dr.second]));
  h.assert(dr.heat[1] > dr.heat[0] && (dr.mem.boarded > 0 || dr.mem.posts > 0) && dr.disc > 0, 'district memory: rampage heat boards windows / posts police, heroics give a discount ' + JSON.stringify([dr.heat, dr.mem, dr.disc]));
  h.assert(dr.reset.posts === 0 && dr.reset.boarded === 0 && dr.reset.hot === 0, 'reset clears district memory ' + JSON.stringify(dr.reset));

  const ev = await h.evalG(() => window.__actEv);
  h.assert(ev.start >= 2 && ev.stop >= 2 && ev.record >= 2 && ev.weStart >= base.we.length - 2, 'activity / world event lifecycle events ' + JSON.stringify([ev.start, ev.stop, ev.record, ev.weStart, ev.weEnd]));
  await h.evalG((G) => {
    G.debug.resetState();
    G.activities.results = true;
  });
};
