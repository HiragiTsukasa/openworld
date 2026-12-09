// Core wiring (foundation / stab-core): the realtime frame-rate cap (G.setFpsCap) and the settings
// key that drives it, G.debug.advance renderEach (every simulated frame rendered) and
// render:false (characters near the camera keep animating: a rider is seated after it), the
// bike's lean axis from the stick (wheelie; cars unaffected), the view-distance scale of the
// chunk rings surviving a quality change, and the 招き猫 collectible naming.

export const timeout = 240;

export default async (page, h) => {
  // ---- fps cap --------------------------------------------------------------------------------
  const cap = await h.evalG((G) => {
    const out = {};
    out.has = typeof G.setFpsCap === 'function';
    out.r30 = G.setFpsCap(30);
    out.cap30 = G.fpsCap;
    out.q30 = Math.round(G.quality.frameCapMs * 10) / 10;
    // the cap never touches the deterministic test clock
    out.frames = G.debug.advance(0.5, { render: false });
    out.r60 = G.setFpsCap(60);
    out.cap60 = G.fpsCap;
    out.q60 = G.quality.frameCapMs;
    out.bad = G.setFpsCap(45);
    // the settings UI forwards the saved value
    G.settings.set('fpsCap', 30);
    out.viaSetting = G.fpsCap;
    G.settings.set('fpsCap', 60);
    out.viaSetting60 = G.fpsCap;
    return out;
  });
  h.log('fps cap ' + JSON.stringify(cap));
  h.assert(cap.has && cap.r30 === 30 && cap.cap30 === 30 && cap.q30 > 33 && cap.q30 < 34, 'G.setFpsCap(30) caps the loop and the resolution controller targets 33 ms (' + JSON.stringify(cap) + ')');
  h.assert(cap.frames === 30, 'advance is not affected by the cap (' + cap.frames + ' frames)');
  h.assert(cap.r60 === 60 && cap.cap60 === 60 && cap.bad === 60, 'G.setFpsCap(60) / invalid values → uncapped');
  h.assert(cap.viaSetting === 30 && cap.viaSetting60 === 60, 'the fpsCap setting drives G.setFpsCap (' + cap.viaSetting + ', ' + cap.viaSetting60 + ')');

  // ---- advance renderEach / render:false --------------------------------------------------------
  const rf = await h.evalG((G) => {
    const D = G.debug;
    const r0 = D.renderedFrames;
    const n = D.advance(0.1, { renderEach: true });
    const each = D.renderedFrames - r0;
    const r1 = D.renderedFrames;
    D.advance(0.1, { render: false });
    const none = D.renderedFrames - r1;
    const r2 = D.renderedFrames;
    D.advance(0.1);
    const one = D.renderedFrames - r2;
    return { n, each, none, one, flagAfter: D.simNoRender };
  });
  h.log('render counts ' + JSON.stringify(rf));
  h.assert(rf.n === 6 && rf.each === 6, 'advance(0.1, {renderEach}) renders every simulated frame (' + rf.each + ')');
  h.assert(rf.none === 0 && rf.one === 1 && rf.flagAfter === false, 'render:false renders nothing, the default renders once (' + JSON.stringify(rf) + ')');

  // ---- a rider is posed after advance(render:false) ---------------------------------------------
  const pose = await h.evalG((G) => {
    const P = G.player;
    if (G.npcs && G.npcs.clear) G.npcs.clear();
    const sp = G.debug.findDriveSpot(P.pos.x, P.pos.z, { length: 60 });
    G.debug.teleport(sp.x, sp.z);
    G.debug.settle(15000);
    const ch = P.character;
    const hipsY = () => {
      const b = ch.bone('hips');
      const v = b.getWorldPosition(new b.position.constructor());
      const g = ch.group.getWorldPosition(new b.position.constructor());
      return v.y - g.y;
    };
    G.debug.advance(0.5, { render: false });
    const stand = hipsY();
    const bike = G.vehicles.spawn('motorcycle', { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw });
    G.debug.advance(0.3, { render: false });
    G.debug.render(); // the character was seen now; every later frame is unrendered
    P.enterVehicle(bike, 0, { instant: true });
    G.debug.advance(0.25, { render: false });
    G.debug.render();
    // nothing is rendered for 0.5 s: the rider (near the camera) is still posed every frame
    const s0 = G.characters.stats();
    G.debug.advance(0.5, { render: false });
    const s1 = G.characters.stats();
    const seatedHeadless = hipsY();
    const state = ch.state;
    G.debug.advance(0.4, { renderEach: true });
    const seatedRendered = hipsY();
    return { stand: +stand.toFixed(3), headless: +seatedHeadless.toFixed(3), rendered: +seatedRendered.toFixed(3), state, ctx: G.input.context, poses: s1.poses - s0.poses, skipped: s1.skipped - s0.skipped, live: s1.live };
  });
  h.log('rider pose ' + JSON.stringify(pose));
  h.assert(pose.ctx === 'bike', 'the player rides the motorcycle (' + pose.ctx + ')');
  h.assert(Math.abs(pose.headless - pose.rendered) < 0.06, 'after advance(render:false) the rider has the same seated pose as with rendering (' + JSON.stringify(pose) + ')');
  h.assert(pose.headless < pose.stand - 0.15, 'the rider sits (hips ' + pose.headless + ' m vs standing ' + pose.stand + ' m)');
  h.assert(pose.poses >= 28, 'characters near the camera are posed every frame while nothing renders (' + pose.poses + ' poses / 30 frames, ' + pose.skipped + ' skipped)');

  // ---- bike lean axis: a simulated stick pulled back gives a wheelie ----------------------------
  const wh = await h.evalG((G) => {
    const v = G.vehicles.playerVehicle;
    const out = { ctx: G.input.context };
    G.input.simulate({ throttle: 1, brake: 0 });
    G.debug.advance(1.2, { render: false });
    out.kmh = Math.round(v.speed * 3.6);
    // stick pulled back 90 % (the pedals stay on the throttle / brake axes)
    G.input.simulate({ move: { x: 0, y: -0.9 }, throttle: 1, brake: 0 });
    let maxPitch = 0;
    for (let i = 0; i < 40; i++) {
      G.debug.advance(1 / 30, { render: false });
      const c = v.controller;
      if (c && c.pitch > maxPitch) maxPitch = c.pitch;
    }
    out.inputPitch = +G.input.pitch.toFixed(2);
    out.maxPitch = +maxPitch.toFixed(3);
    // a thumb resting near the centre does nothing (dead zone)
    G.input.simulate({ move: { x: 0, y: -0.2 }, throttle: 1, brake: 0 });
    G.debug.advance(1 / 30, { render: false });
    out.deadZone = G.input.pitch;
    G.input.simulate(null);
    G.player.exitVehicle({ instant: true });
    G.vehicles.clear();
    // cars: the same stick does not pitch anything
    const sp = G.player.pos;
    const car = G.vehicles.spawn('sedan', { pos: { x: sp.x + 3, z: sp.z }, yaw: 0 });
    G.player.enterVehicle(car, 0, { instant: true });
    G.input.simulate({ move: { x: 0, y: -0.9 }, throttle: 1, brake: 0 });
    G.debug.advance(1 / 30, { render: false });
    out.carCtx = G.input.context;
    out.carPitch = G.input.pitch;
    G.input.simulate(null);
    G.player.exitVehicle({ instant: true });
    G.vehicles.clear();
    return out;
  });
  h.log('wheelie ' + JSON.stringify(wh));
  h.assert(wh.ctx === 'bike' && wh.inputPitch > 0.8, 'in the bike context the stick drives input.pitch (' + wh.inputPitch + ')');
  h.assert(wh.maxPitch > 0.15, 'pulling the stick back with throttle lifts the front wheel (pitch ' + wh.maxPitch + ' rad at ' + wh.kmh + ' km/h)');
  h.assert(wh.deadZone === 0, 'a small stick offset is inside the dead zone (' + wh.deadZone + ')');
  h.assert(wh.carCtx === 'car' && wh.carPitch === 0, 'cars ignore the stick pitch (' + wh.carCtx + ' ' + wh.carPitch + ')');

  // ---- view-distance scale survives a quality change ---------------------------------------------
  const vs = await h.evalG((G) => {
    const C = G.chunks;
    const out = { has: typeof C.setViewScale === 'function' };
    const q0 = G.quality.level;
    const base = { lod1: C.radii.lod1, lod2: C.radii.lod2 };
    C.setViewScale(1.5);
    out.scaled = { lod1: C.radii.lod1, lod2: C.radii.lod2, k: C.viewScale };
    G.debug.setQuality(q0 === 'low' ? 'medium' : 'low');
    G.debug.setQuality(q0);
    out.afterQuality = { lod1: C.radii.lod1, lod2: C.radii.lod2, k: C.viewScale };
    C.setViewScale(1);
    out.back = { lod1: C.radii.lod1, lod2: C.radii.lod2 };
    out.base = base;
    return out;
  });
  h.log('view scale ' + JSON.stringify(vs));
  h.assert(vs.has && vs.scaled.lod2 > vs.base.lod2 * 1.4, 'setViewScale(1.5) widens the far ring (' + JSON.stringify(vs.scaled) + ')');
  h.assert(vs.afterQuality.lod2 === vs.scaled.lod2 && vs.afterQuality.k === 1.5, 'the view scale persists through a quality change (' + JSON.stringify(vs.afterQuality) + ')');
  h.assert(vs.back.lod2 === vs.base.lod2 && vs.back.lod1 === vs.base.lod1, 'setViewScale(1) restores the preset radii');

  // ---- collectible naming ------------------------------------------------------------------------
  const nm = await h.evalG((G) => {
    const def = G.inventory.itemDefs ? G.inventory.itemDefs.collectible : null;
    const ach = G.stats && G.stats.ACHIEVEMENTS ? G.stats.ACHIEVEMENTS.find((x) => x.id === 'treasure') : null;
    return { def: def ? def.name : null, ach: ach ? ach.desc : null };
  });
  h.log('naming ' + JSON.stringify(nm));
  h.assert(nm.def === '招き猫' && (nm.ach === null || /招き猫/.test(nm.ach)), 'the collectible is called 招き猫 (' + JSON.stringify(nm) + ')');
};
