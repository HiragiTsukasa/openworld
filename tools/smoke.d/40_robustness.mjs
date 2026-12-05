// Robustness: edge cases from the foundation engine review.
//
//   teleport into the sea → swimming at the surface · the world edge holds boats / aircraft
//   (no freeze, no escape) · out-of-world / airborne saves restore a safe position · the game
//   clock is saved · settings are validated · jobs can park until the next frame · time-scale
//   requests stack · the dynamic resolution does not collapse on a 30 Hz capped display.

export const timeout = 600;

export default async (page, h) => {
  // ---- teleport over deep water → surface, not seabed ------------------------------------------
  const sea = await h.evalG((G) => {
    const w = G.world;
    let x = NaN;
    for (let r = 2400; r < 7000; r += 40) {
      if (w.waterLevelAt(-r, 300) - w.groundAt(-r, 300) > 8) {
        x = -r;
        break;
      }
    }
    if (!Number.isFinite(x)) return { x };
    const t = G.debug.teleport(x, 300);
    G.debug.advance(0.5, { render: false });
    return { x, ty: t.y, depth: w.waterLevelAt(G.player.pos.x, G.player.pos.z) - G.player.pos.y, state: G.player.state };
  });
  h.log('sea teleport: ' + JSON.stringify(sea));
  h.assert(Number.isFinite(sea.x) && sea.state === 'swim' && sea.depth > 0.5 && sea.depth < 2.2, 'teleport over deep water puts the player at the surface (' + JSON.stringify(sea) + ')');

  // ---- world edge: a boat driven east is held inside, the controls keep working ------------------
  const edge = await h.evalG((G) => {
    const LIM = G.config.WORLD_LIMIT;
    const p = G.player;
    G.vehicles.clear();
    G.debug.teleport(LIM - 260, 0);
    G.debug.settle();
    const boat = G.vehicles.spawn('speedboat', { pos: { x: LIM - 250, y: 0.5, z: 0 }, yaw: Math.PI / 2 });
    p.enterVehicle(boat, 0, { instant: true });
    G.input.simulate({ move: { x: 0, y: 1 }, buttons: { sprint: true } });
    let maxX = -Infinity;
    for (let i = 0; i < 40; i++) {
      G.debug.advance(0.5, { render: false });
      if (boat.pos.x > maxX) maxX = boat.pos.x;
    }
    const out = { LIM, ZONE: G.config.WORLD_EDGE_ZONE, maxX, x: boat.pos.x, suspended: boat.suspended, enabled: boat.body.isEnabled(), state: p.state };
    // a helicopter dropped outside the world is brought back, not frozen
    const heli = G.vehicles.spawn('helicopter', { pos: { x: LIM + 140, y: 60, z: 20 }, yaw: 0 });
    G.debug.advance(1, { render: false });
    out.heli = { x: heli.pos.x, suspended: heli.suspended, enabled: heli.body.isEnabled() };
    G.input.simulate(null);
    p.exitVehicle({ instant: true });
    G.vehicles.clear();
    // out-of-world positions are clamped
    p.teleport(50000, NaN, -1e308, 0);
    out.clamp = [p.pos.x, p.pos.z];
    return out;
  });
  h.log('edge: ' + JSON.stringify(edge));
  h.assert(edge.maxX <= edge.LIM + 1 && edge.maxX > edge.LIM - edge.ZONE && !edge.suspended && edge.enabled, 'a boat at the world edge is held inside and stays simulated (' + JSON.stringify(edge) + ')');
  h.assert(edge.heli.x <= edge.LIM + 1 && !edge.heli.suspended && edge.heli.enabled, 'a vehicle outside the world is brought back, not frozen (' + JSON.stringify(edge.heli) + ')');
  h.assert(edge.clamp[0] === edge.LIM && edge.clamp[1] === -edge.LIM, 'teleport clamps to the world limit (' + edge.clamp + ')');

  // ---- saves: airborne / out of world / clock -------------------------------------------------
  const saves = await h.evalG((G) => {
    const p = G.player;
    const sp = G.world.spawnPoint;
    const out = {};
    G.vehicles.clear();
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.settle();
    G.debug.advance(0.5, { render: false });
    // fly a helicopter 250 m up, save, load → the player is on the ground and alive
    const heli = G.vehicles.spawn('helicopter', { pos: { x: sp.x + 6, y: sp.y + 1, z: sp.z }, yaw: 0 });
    p.enterVehicle(heli, 0, { instant: true });
    heli.body.setTranslation({ x: sp.x + 6, y: sp.y + 250, z: sp.z }, true);
    G.debug.advance(0.2, { render: false });
    G.debug.setTime(22.5);
    const day = G.time.day;
    const snap = G.save.collect();
    out.saved = snap.data.player;
    out.time = snap.data.time;
    let died = 0;
    const off = G.events.on('player:died', () => died++);
    G.debug.setTime(9);
    G.save.apply(snap);
    G.debug.advance(4, { render: false });
    off();
    out.afterLoad = { died, alive: p.alive, state: p.state, health: p.health, dy: p.pos.y - G.world.groundAt(p.pos.x, p.pos.z) };
    out.clock = { hour: G.time.hour, day: G.time.day, wantDay: day };
    // a save far outside the world loads at the spawn point
    G.save.apply({ data: { player: { x: 50000, y: 3, z: 50000, yaw: 0, health: 100, armor: 0 } } });
    G.debug.advance(0.5, { render: false });
    out.outside = { x: p.pos.x, z: p.pos.z, inBounds: G.world.inBounds(p.pos.x, p.pos.z), nearSpawn: Math.hypot(p.pos.x - sp.x, p.pos.z - sp.z) < 1 };
    G.vehicles.clear();
    G.debug.setTime(8);
    return out;
  });
  h.log('saves: ' + JSON.stringify(saves));
  h.assert(saves.out !== null && saves.afterLoad.died === 0 && saves.afterLoad.alive && Math.abs(saves.afterLoad.dy) < 0.5, 'a save taken while flying restores the player on the ground, alive (' + JSON.stringify(saves.afterLoad) + ')');
  h.assert(saves.time && Math.abs(saves.clock.hour - 22.5) < 0.1 && saves.clock.day === saves.clock.wantDay, 'the game clock is saved and restored (' + JSON.stringify(saves.clock) + ')');
  h.assert(saves.outside.inBounds && saves.outside.nearSpawn, 'an out-of-world save loads at the spawn point (' + JSON.stringify(saves.outside) + ')');

  // ---- settings validation ----------------------------------------------------------------
  const settings = await h.evalG((G) => {
    const S = G.settings;
    const before = S.get('lookSensitivity');
    S.set('lookSensitivity', 'fast');
    const rejected = S.get('lookSensitivity') === before;
    S.set('lookSensitivity', '1.5');
    const converted = S.get('lookSensitivity') === 1.5;
    S.set('lookSensitivity', 99);
    const clamped = S.get('lookSensitivity') <= 5;
    S.set('lookSensitivity', before);
    S.set('quality', 'potato');
    const quality = S.get('quality') !== 'potato';
    return { rejected, converted, clamped, quality };
  });
  h.assert(settings.rejected && settings.converted && settings.clamped && settings.quality, 'settings are validated (' + JSON.stringify(settings) + ')');

  // ---- jobs: NEXT_FRAME parks a waiting job, lower priorities still run --------------------------
  const jobs = await h.evalG((G) => {
    let ready = false;
    let steps = 0;
    let low = 0;
    const waiter = G.jobs.add(function* () {
      while (!ready) {
        steps++;
        yield G.jobs.NEXT_FRAME;
      }
    }, { priority: 10 });
    G.jobs.add(function* () {
      low++;
    }, { priority: 0 });
    for (let i = 0; i < 10; i++) G.debug.advance(1 / 60, { render: false });
    const out = { steps, low };
    ready = true;
    G.debug.advance(2 / 60, { render: false });
    out.done = waiter.done;
    return out;
  });
  h.assert(jobs.steps <= 12 && jobs.low === 1 && jobs.done, 'a job waiting with NEXT_FRAME runs once per frame and does not starve others (' + JSON.stringify(jobs) + ')');

  // ---- time scale requests stack ----------------------------------------------------------------
  const scale = await h.evalG((G) => {
    const T = G.time;
    const a = T.pushScale(0.4);
    const b = T.pushScale(0.2);
    const s1 = T.scale;
    a();
    const s2 = T.scale;
    b();
    b();
    const s3 = T.scale;
    return [s1, s2, s3];
  });
  h.assert(Math.abs(scale[0] - 0.2) < 1e-9 && Math.abs(scale[1] - 0.2) < 1e-9 && scale[2] === 1, 'time-scale requests stack and release independently (' + scale + ')');

  // ---- dynamic resolution vs a 30 Hz capped display --------------------------------------------
  const dyn = await h.evalG((G) => {
    const Q = G.quality;
    const auto = Q.auto;
    const scale0 = Q.renderScale;
    Q.auto = true;
    Q.setRenderScale(1, 'manual');
    for (let i = 0; i < 3000; i++) Q.sampleFrame(33.4, 2);
    const capped = Q.renderScale;
    const cap = Q.frameCapMs;
    // a GPU-bound frame (time falls with the resolution) still lowers the resolution
    for (let i = 0; i < 600; i++) Q.sampleFrame(10 + 50 * Q.renderScale * Q.renderScale, 2);
    const slow = Q.renderScale;
    Q.auto = auto;
    Q.setRenderScale(scale0, 'manual');
    return { capped, cap, slow };
  });
  h.assert(dyn.capped === 1 && dyn.cap > 30 && dyn.slow < 1, 'dynamic resolution keeps full resolution on a 30 Hz capped display (' + JSON.stringify(dyn) + ')');

  // ---- contract shapes later modules code against (contract-conformance review) ---------------
  const c = await h.evalG((G) => {
    const out = {};
    out.characters = typeof G.characters.createCharacter === 'function' && !!G.characters.CHARACTER_PRESETS && !!G.characters.CHARACTER_PRESETS.business;
    out.vmodels = typeof G.vehicleModels.createVehicleModel === 'function';
    const f = G.cameraRig.getForward();
    out.forward = !!f && Math.abs(f.length() - 1) < 1e-3;
    // carjack: the player takes an occupied driver seat → the NPC is pulled out, vehicle:stolen
    const p = G.player;
    const sp = G.world.spawnPoint;
    G.vehicles.clear();
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.settle();
    const ln = G.roads.nearestLane(sp.x, sp.z, 200);
    const v = G.vehicles.spawn('sedan', { pos: { x: ln.x, y: ln.y + 0.3, z: ln.z }, yaw: 0 });
    G.debug.advance(0.3, { render: false });
    const npc = G.npcs.spawn({ pos: { x: ln.x + 2, y: ln.y, z: ln.z + 2 } });
    npc.enterVehicle(v, 0);
    let stolen = null;
    const off = G.events.on('vehicle:stolen', (e) => (stolen = { vehicle: e.vehicle === v, from: e.from === npc }));
    p.enterVehicle(v, 0, { instant: true });
    off();
    out.jack = { seat: p.seat, driver: v.driver === p, npcOut: npc.vehicle === null, stolen };
    p.exitVehicle({ instant: true });
    G.vehicles.clear();
    if (G.npcs.despawn) G.npcs.despawn(npc);
    // a finger holding the joystick keeps steering across a context switch (foot → car)
    const canvas = G.renderer.canvas;
    const r = canvas.getBoundingClientRect();
    const ev = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y }));
    const jx = r.width * 0.2;
    const jy = r.height * 0.85;
    const v2 = G.vehicles.spawn('sedan', { pos: { x: ln.x, y: ln.y + 0.3, z: ln.z }, yaw: 0 });
    G.debug.advance(0.3, { render: false });
    if (G.input.isTouch) {
      ev('pointerdown', jx, jy);
      ev('pointermove', jx + 60, jy);
      G.debug.advance(1 / 60, { render: false });
      const footX = G.input.move.x;
      p.enterVehicle(v2, 0, { instant: true });
      ev('pointermove', jx + 70, jy);
      G.debug.advance(2 / 60, { render: false });
      out.stick = { footX, ctx: G.input.context, steer: G.input.steer };
      ev('pointerup', jx + 70, jy);
      G.debug.advance(1 / 60, { render: false });
      p.exitVehicle({ instant: true });
    }
    G.vehicles.clear();
    // listPanel: tabs without their own items show the shared items, onTab fires
    let tabs = 0;
    const handle = G.ui.listPanel({ title: 'テスト', items: [{ label: '商品A', price: 100 }], tabs: [{ id: 'a', label: 'タブ1' }, { id: 'b', label: 'タブ2' }], onTab: () => tabs++ });
    const text = document.querySelector('#ui').innerText;
    out.list = text.includes('商品A') && text.includes('タブ1') && tabs === 1;
    handle.close();
    return out;
  });
  h.log('contract: ' + JSON.stringify(c));
  h.assert(c.characters && c.vmodels, 'createCharacter / CHARACTER_PRESETS / createVehicleModel are on G (' + JSON.stringify(c) + ')');
  h.assert(c.forward, 'cameraRig.getForward() works without an out vector');
  h.assert(c.jack.seat === 0 && c.jack.driver && c.jack.npcOut && c.jack.stolen && c.jack.stolen.vehicle && c.jack.stolen.from, 'carjack emits vehicle:stolen {vehicle, from} (' + JSON.stringify(c.jack) + ')');
  h.assert(c.list, 'listPanel tabs without items show the shared items');
  h.assert(!c.stick || (c.stick.footX > 0.5 && c.stick.ctx === 'car' && c.stick.steer > 0.5), 'the held joystick keeps working after entering a car (' + JSON.stringify(c.stick) + ')');
};
