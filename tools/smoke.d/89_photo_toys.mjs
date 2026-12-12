// Photo mode + toys (G.photo / G.sandbox.toys; src/gameplay/photomode.js, pho_*.js, sbx_toys.js,
// sbx_fireworks.js): photo mode freezes time, hides the HUD, moves a free camera, captures a
// non-blank image, detects a spawned NPC in frame and restores time scale / HUD / camera / input
// context exactly on exit. Ropes hold two bodies together, balloons lift a prop, toys place and
// score (soccer goal, basketball with aim assist, human cannon launch), caps hold under spam and
// one-tap 全消去 removes everything the sandbox owns.
//
// Stage: open ground in front of the airport runway (from G.world.sites, never hard-coded).

export const timeout = 300;

export default async (page, h) => {
  // ---- setup ------------------------------------------------------------------------------------------------
  const setup = await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    if (G.traffic && G.traffic.clear) G.traffic.clear();
    G.npcs.ambient = false;
    if (G.animals && G.animals.clear) G.animals.clear();
    G.sandbox.reset();
    G.gadgets.reset();
    if (G.photo.active) G.photo.exit();
    G.debug.seedRandom(89);
    G.debug.setTime(13);
    G.debug.setWeather('clear');
    if (G.police) G.police.reset();
    const R = G.world.sites && G.world.sites.runway;
    const yaw = R ? R.yaw : 0;
    const X0 = R ? R.x - Math.sin(yaw) * 250 : G.world.spawnPoint.x;
    const Z0 = R ? R.z - Math.cos(yaw) * 250 : G.world.spawnPoint.z;
    const at = (d, side) => ({ x: X0 + Math.sin(yaw) * d - Math.cos(yaw) * side, y: NaN, z: Z0 + Math.cos(yaw) * d + Math.sin(yaw) * side });
    window.__pt = { X0, Z0, yaw, at };
    G.debug.teleport(X0, Z0);
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    p.teleport(X0, NaN, Z0, yaw);
    G.cameraRig.setMode('follow');
    G.debug.settle(20000);
    G.debug.advance(0.3, { render: false });
    const need = ['enter', 'exit', 'toggle', 'setLook', 'shoot', 'subjectsInFrame', 'focusAt', 'addSticker', 'setAutoCinema'];
    const tneed = ['place', 'remove', 'clear', 'connect', 'clearRopes', 'useTool', 'paint', 'stats'];
    return {
      runway: !!R,
      missing: need.filter((k) => typeof G.photo[k] !== 'function'),
      tmissing: tneed.filter((k) => typeof G.sandbox.toys[k] !== 'function').concat(typeof G.sandbox.clearAll === 'function' ? [] : ['clearAll']),
      toyKinds: G.sandbox.toys.ids.length,
      toyGadgets: G.gadgets.list.filter((g) => g.kind === 'toy').length,
      state: p.state,
    };
  });
  h.log('setup: ' + JSON.stringify(setup));
  h.assert(setup.missing.length === 0, 'photo API complete (' + setup.missing + ')');
  h.assert(setup.tmissing.length === 0, 'toys API complete (' + setup.tmissing + ')');
  h.assert(setup.toyKinds >= 9 && setup.toyGadgets >= 5, 'toy catalogue + toy tools');

  // ---- photo mode: enter → free camera → capture → subjects → exit restores everything -------------------------
  const photo = await h.evalG((G) => {
    const { yaw } = window.__pt;
    const p = G.player;
    const npc = G.debug.spawnNpc({ pos: { x: p.pos.x + Math.sin(yaw) * 6, y: NaN, z: p.pos.z + Math.cos(yaw) * 6 } });
    if (npc && npc.setBehavior) npc.setBehavior('idle');
    G.debug.advance(0.5, { render: false });
    const before = { paused: G.time.paused, scale: G.time.scale, mode: G.cameraRig.mode, hud: G.hud.visible !== false, ctx: G.input.context, fov: G.camera.fov };
    let shots = 0;
    const off = G.events.on('photo:shot', () => shots++);
    const entered = G.photo.enter();
    const inside = { active: G.photo.active, paused: G.time.paused, mode: G.cameraRig.mode, hud: G.hud.visible !== false, ctx: G.input.context, ui: !!document.querySelector('.pho') };
    // move the free camera with the joystick
    const f = G.cameraRig.free;
    const p0 = f.pos.clone();
    if (G.photo._stick) G.photo._stick(0, 1);
    else G.input.feedMove(0, 1);
    G.debug.advance(0.6, { render: false });
    if (G.photo._stick) G.photo._stick(0, 0);
    else G.input.feedMove(0, 0);
    const moved = f.pos.distanceTo(p0);
    // frame the NPC: 4 m in front of it, looking back at it
    const n = npc.pos;
    f.pos.set(n.x - Math.sin(yaw) * 4, n.y + 1.3, n.z - Math.cos(yaw) * 4);
    f.yaw = yaw;
    f.pitch = 0.05;
    G.photo.setLook({ filter: 'vivid', frame: 'polaroid', fov: 55 });
    G.debug.advance(0.2);
    const subj = G.photo.subjectsInFrame();
    const sn = subj.find((s) => s.entity === npc);
    const shotN = G.photo.shoot();
    const shot = shotN > 0 ? G.photo.lastShot : null;
    const back = document.querySelector('.pho-over [data-act="back"]');
    if (back) back.click();
    G.photo.exit();
    G.debug.advance(0.2, { render: false });
    const after = { paused: G.time.paused, scale: G.time.scale, mode: G.cameraRig.mode, hud: G.hud.visible !== false, ctx: G.input.context, fov: G.camera.fov, ui: !!document.querySelector('.pho'), active: G.photo.active };
    off && off();
    return {
      entered, before, inside, after, moved: +moved.toFixed(2),
      npcSeen: !!sn, cov: sn ? sn.coverage : 0, subjTypes: subj.map((s) => s.type),
      shot: shot ? { ok: typeof shot.url === 'string' && shot.url.indexOf('data:image/jpeg') === 0, w: shot.w, h: shot.h, mean: shot.mean, std: shot.std, thumb: !!shot.thumb } : null,
      gallery: G.photo.gallery.length, shots,
      errors: G.debug.errors.map((e) => e.msg).slice(0, 4),
    };
  });
  h.log('photo: ' + JSON.stringify(photo));
  h.assert(photo.entered && photo.inside.active && photo.inside.ui, 'photo mode opens its UI');
  h.assert(photo.inside.paused && photo.inside.mode === 'photo' && !photo.inside.hud, 'photo mode freezes time, takes the camera, hides the HUD');
  h.assert(photo.moved > 0.3, 'the joystick moves the free camera (' + photo.moved + ' m)');
  h.assert(photo.npcSeen && photo.cov > 0.001, 'subjectsInFrame() detects the spawned NPC (' + photo.subjTypes + ')');
  h.assert(photo.shot && photo.shot.ok && photo.shot.w >= 200 && photo.shot.std > 8 && photo.shot.thumb, 'capture returns a non-blank JPEG (std ' + (photo.shot && photo.shot.std) + ')');
  h.assert(photo.gallery >= 1 && photo.shots >= 1, 'the shot lands in the gallery + photo:shot event');
  const b = photo.before;
  const a = photo.after;
  h.assert(!a.active && !a.ui && a.paused === b.paused && a.scale === b.scale && a.mode === b.mode && a.hud === b.hud && a.ctx === b.ctx, 'exit restores pause, time scale, camera mode, HUD and input context');
  h.assert(Math.abs(a.fov - b.fov) < 0.5, 'exit restores the camera FOV');
  h.assert(photo.errors.length === 0, 'no photo errors (' + photo.errors + ')');

  // ---- hint cards in photo mode: its own (context 'photo') show inside it, all others wait ------------------------
  const ph = await h.evalG((G) => {
    const U = G.ui;
    const out = {};
    U.clearHints();
    G.photo.enter();
    G.debug.advance(0.1, { render: false });
    // the real intro: when it was queued (not seen yet this save), it shows inside photo mode
    const intro = U.currentHint();
    out.intro = !intro || intro.context === 'photo';
    U.clearHints();
    U.hintCard('スモーク:ふつうのヒント', { context: 'smoke_other', duration: 30 });
    U.hintCard('スモーク:フォトのヒント', { context: 'photo', duration: 30, while: () => !!(G.photo && G.photo.active) });
    G.debug.advance(0.2, { render: false });
    const c = U.currentHint();
    out.photoShown = !!c && c.context === 'photo';
    out.otherQueued = U.queuedHints().some((q) => q.context === 'smoke_other');
    const n = document.querySelector('.mg-hintcard');
    const r = n && n.getBoundingClientRect();
    out.atTop = !!r && r.top < innerHeight * 0.4;
    G.photo.exit();
    G.debug.advance(0.2, { render: false });
    const c2 = U.currentHint();
    out.photoGone = !U.queuedHints().some((q) => q.context === 'photo') && !(c2 && c2.context === 'photo');
    out.otherAfter = !!c2 && c2.context === 'smoke_other';
    U.clearHints();
    return out;
  });
  h.assert(Object.values(ph).every(Boolean), 'photo hints: own card shows inside photo mode at the top, others wait until exit, the photo card never outlives it (' + JSON.stringify(ph) + ')');

  // ---- entry from the pause menu: a row registered through G.menus.addPauseRow ------------------------------------
  const prow = await h.evalG((G) => {
    const out = { registered: !!(G.menus.pauseRows && G.menus.pauseRows.includes('photo')) };
    G.menus.openPause();
    const acts = [...document.querySelectorAll('.mg-ps [data-act]')].map((n) => n.dataset.act);
    out.order = acts.indexOf('photo') > acts.indexOf('map') && acts.indexOf('photo') < acts.indexOf('settings');
    out.injected = document.querySelectorAll('.mg-ps [data-act="photo"]').length;
    const row = document.querySelector('.mg-ps [data-act="photo"]');
    if (row) row.click();
    out.active = G.photo.active && !G.menus.pauseShown && !!document.querySelector('.pho');
    out.touchHidden = !G.touch.hiddenBy || G.touch.hiddenBy.includes('photo');
    G.photo.exit();
    out.exited = !G.photo.active && !G.time.paused && (!G.touch.hiddenBy || !G.touch.hiddenBy.includes('photo'));
    // while photo mode is on, the row is not offered (re-opened pause from inside)
    return out;
  });
  h.log('pause row: ' + JSON.stringify(prow));
  h.assert(prow.registered && prow.injected === 1 && prow.order, 'photo mode row registered via addPauseRow, between マップ and 設定 (' + JSON.stringify(prow) + ')');
  h.assert(prow.active && prow.touchHidden && prow.exited, 'the pause row enters photo mode (touch hidden by token) and exit restores (' + JSON.stringify(prow) + ')');

  // ---- ropes + balloons + paint ---------------------------------------------------------------------------------
  const rope = await h.evalG((G) => {
    const { at, yaw } = window.__pt;
    const S = G.sandbox;
    const a = S.spawn('prop', 'crate', { pos: at(10, 4) });
    const b = S.spawn('prop', 'crate', { pos: at(13, 4) });
    const c = S.spawn('prop', 'crate', { pos: at(10, -5) });
    G.debug.advance(1, { render: false });
    const r = S.toys.connect({ entity: a, point: a.pos.clone() }, { entity: b, point: b.pos.clone() });
    // fling b away: the rope must hold it
    let maxD = 0;
    for (let i = 0; i < 40; i++) {
      if (b.body) b.body.setLinvel({ x: Math.sin(yaw) * 8, y: 1, z: Math.cos(yaw) * 8 }, true);
      G.debug.advance(1 / 20, { render: false });
      maxD = Math.max(maxD, a.pos.distanceTo(b.pos));
    }
    const y0 = c.pos.y;
    const bal = S.act('balloon', c);
    G.debug.advance(3, { render: false });
    const lift = c.pos.y - y0;
    // a rope to the world
    const w = at(16, -5);
    const r2 = S.toys.connect({ entity: c, point: c.pos.clone() }, { point: { x: w.x, y: G.world.groundAt(w.x, w.z), z: w.z } });
    const car = S.spawn('vehicle', 'sedan', { pos: at(18, 8), yaw });
    G.debug.advance(0.3, { render: false });
    const painted = S.toys.paint(car, car.pos, { x: 0, y: 1, z: 0 }, 0xff3d71);
    return {
      rope: !!r, len: r ? +r.len.toFixed(2) : 0, maxD: +maxD.toFixed(2), valid: r ? r.joint.isValid() : false,
      bal, lift: +lift.toFixed(2), world: !!r2, painted, paint: car.sbxPaint === 0xff3d71,
      ropes: S.toys.stats().ropes, errors: G.debug.errors.map((e) => e.msg).slice(0, 4),
    };
  });
  h.log('rope: ' + JSON.stringify(rope));
  h.assert(rope.rope && rope.valid && rope.maxD <= rope.len + 0.4, 'a rope joint connects two bodies and holds (' + rope.maxD + ' ≤ ' + rope.len + ')');
  h.assert(rope.bal && rope.lift > 1.5, 'balloons lift a prop (' + rope.lift + ' m)');
  h.assert(rope.world && rope.ropes === 2, 'a rope can tie a body to the world');
  h.assert(rope.paint && !!rope.painted, 'paint recolours a vehicle');
  h.assert(rope.errors.length === 0, 'no rope errors (' + rope.errors + ')');

  // ---- toys: every kind places; soccer goal, hoop score, cannon launch -------------------------------------------------
  const toys = await h.evalG((G) => {
    const { at, yaw, X0, Z0 } = window.__pt;
    const T = G.sandbox.toys;
    const p = G.player;
    p.teleport(X0, NaN, Z0, yaw);
    G.debug.advance(0.3, { render: false });
    const ev = { goal: 0, score: 0, cannon: 0, place: 0 };
    const offs = [
      G.events.on('toy:goal', () => ev.goal++),
      G.events.on('toy:score', () => ev.score++),
      G.events.on('toy:cannon', () => ev.cannon++),
      G.events.on('toy:place', () => ev.place++),
    ];
    const placed = {};
    for (const k of T.ids) {
      if (k === 'dominoes' || k === 'carsoccer') continue;
      const t = T.place(k, { pos: at(-30 - Object.keys(placed).length * 24, 0), yaw });
      placed[k] = !!t;
    }
    G.debug.advance(1, { render: false });
    // soccer: roll the ball into a goal
    const soc = T.list.find((t) => t.toy === 'soccer');
    const g = soc.goals[0];
    const ball = soc.ball;
    const dx = g.pos.x - ball.pos.x;
    const dz = g.pos.z - ball.pos.z;
    const l = Math.hypot(dx, dz);
    ball.body.setLinvel({ x: (dx / l) * 14, y: 1.5, z: (dz / l) * 14 }, true);
    G.debug.advance(2.5, { render: false });
    // hoop: carry the ball and throw it from 4.5 m (aim assist)
    const hoop = T.list.find((t) => t.toy === 'hoop');
    const rim = hoop.rim;
    const ox = Math.sin(hoop.yaw) * 4.5;
    const oz = Math.cos(hoop.yaw) * 4.5;
    const py = Math.atan2(-ox, -oz);
    p.teleport(rim.x + ox, NaN, rim.z + oz, py);
    G.debug.advance(0.3, { render: false });
    hoop.ball.body.setTranslation({ x: p.pos.x, y: p.pos.y + 1, z: p.pos.z }, true);
    G.debug.advance(0.1, { render: false });
    G.cameraRig.yaw = py;
    const carried = G.interaction.carry(hoop.ball);
    G.debug.advance(0.3, { render: false });
    G.interaction.throwCarried(13);
    G.debug.advance(2.5, { render: false });
    // cannon
    const can = T.list.find((t) => t.toy === 'cannon');
    p.teleport(can.pos.x + 1.5, NaN, can.pos.z, yaw);
    G.debug.advance(0.3, { render: false });
    const y0 = p.pos.y;
    can.acts[0].action(p);
    G.debug.advance(1.3, { render: false });
    const st = p.state;
    let maxY = p.pos.y;
    for (let i = 0; i < 15; i++) {
      G.debug.advance(0.1, { render: false });
      maxY = Math.max(maxY, p.pos.y);
    }
    // fireworks show + dance floor tick without errors
    const fw = T.list.find((t) => t.toy === 'fireworks');
    fw.acts[0].action(p);
    G.debug.advance(3, { render: false });
    const fws = T.fireworks.stats();
    for (const o of offs) if (typeof o === 'function') o();
    return { placed, ev, carried, hoopTotal: hoop.total, soccer: soc.score, cannon: { st, rise: +(maxY - y0).toFixed(1) }, fws, stats: T.stats(), errors: G.debug.errors.map((e) => e.msg).slice(0, 4) };
  });
  h.log('toys: ' + JSON.stringify(toys));
  h.assert(Object.values(toys.placed).every(Boolean), 'every toy kind places (' + JSON.stringify(toys.placed) + ')');
  h.assert(toys.ev.goal >= 1 && toys.soccer.A + toys.soccer.B >= 1, 'a soccer goal scores (toy:goal)');
  h.assert(toys.carried && toys.ev.score >= 1 && toys.hoopTotal >= 2, 'the basketball aim assist scores (toy:score)');
  h.assert(toys.ev.cannon === 1 && toys.cannon.st === 'ragdoll' && toys.cannon.rise > 6, 'the human cannon launches the player (' + toys.cannon.rise + ' m)');
  h.assert(toys.fws.sparks > 0, 'the fireworks show bursts');
  h.assert(toys.errors.length === 0, 'no toy errors (' + toys.errors + ')');

  // ---- caps under spam, then 全消去 --------------------------------------------------------------------------------
  const caps = await h.evalG((G) => {
    const { at, yaw, X0, Z0 } = window.__pt;
    const S = G.sandbox;
    const T = S.toys;
    const p = G.player;
    G.debug.advance(4, { render: false });
    if (p.state !== 'foot') p.setState('foot');
    p.teleport(X0, NaN, Z0, yaw);
    G.debug.advance(0.3, { render: false });
    for (let i = 0; i < 60; i++) S.spawn('prop', 'crate', { pos: at(20 + (i % 8) * 1.5, 10 + ((i / 8) | 0) * 1.5) });
    for (let i = 0; i < 14; i++) T.place(i % 2 ? 'hoop' : 'fireworks', { pos: at(-40 - i * 6, 20), yaw });
    const crates = S.spawned.filter((e) => e.sbxKind === 'prop');
    for (let i = 0; i + 1 < crates.length && i < 30; i += 2) T.connect({ entity: crates[i], point: crates[i].pos.clone() }, { entity: crates[i + 1], point: crates[i + 1].pos.clone() });
    for (let i = 0; i < 12; i++) S.act('balloon', crates[i]);
    for (let i = 0; i < 60; i++) T.fireworks.launch(p.pos, {});
    G.debug.advance(0.5, { render: false });
    const peak = { props: S.spawned.filter((e) => e.sbxKind === 'prop').length, toys: T.list.length, ropes: T.stats().ropes, balloons: S.stats().inspect.balloons, shells: T.fireworks.stats().shells, budget: S.budget() };
    const n = S.clearAll();
    G.debug.advance(0.5, { render: false });
    const toyEnts = G.entities.byType ? [...G.entities.byType('toy')].length : 0;
    const after = { spawned: S.spawned.length, toys: T.list.length, ropes: T.stats().ropes, balloons: S.stats().inspect.balloons, sparks: T.fireworks.stats().sparks, shells: T.fireworks.stats().shells, toyEnts, chaos: S.chaos.active.length };
    return { peak, n, after, caps: { prop: S.caps.prop, toys: T.cap }, errors: G.debug.errors.map((e) => e.msg).slice(0, 4) };
  });
  h.log('caps: ' + JSON.stringify(caps));
  h.assert(caps.peak.props <= caps.caps.prop, 'prop cap holds under spam (' + caps.peak.props + ')');
  h.assert(caps.peak.toys <= caps.caps.toys, 'toy cap holds under spam (' + caps.peak.toys + ')');
  h.assert(caps.peak.ropes <= 8 && caps.peak.balloons <= 6 && caps.peak.shells <= 24, 'rope / balloon / firework caps hold');
  h.assert(caps.peak.budget.total <= caps.peak.budget.cap + 12, 'the global sandbox budget stays bounded (' + caps.peak.budget.total + ')');
  h.assert(caps.n > 0 && Object.values(caps.after).every((v) => v === 0), '全消去 removes every sandbox entity (' + JSON.stringify(caps.after) + ')');
  h.assert(caps.errors.length === 0, 'no cap errors (' + caps.errors + ')');

  // ---- leave the world as found ------------------------------------------------------------------------------------
  await h.evalG((G) => {
    G.sandbox.reset();
    G.gadgets.reset();
    if (G.photo.active) G.photo.exit();
    G.photo.gallery.length = 0;
    G.input.simulate(null);
    G.cameraRig.setMode('follow');
    if (G.player.state !== 'foot') G.player.respawn();
    G.npcs.ambient = true;
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(1);
    if (G.police) G.police.reset();
    delete window.__pt;
  });
};
