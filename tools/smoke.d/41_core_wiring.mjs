// Core wiring (foundation / stab-core): the realtime frame-rate cap (G.setFpsCap) and the settings
// key that drives it, G.debug.advance renderEach (every simulated frame rendered) and
// render:false (characters near the camera keep animating: a rider is seated after it), the
// bike's lean axis from the stick (wheelie; cars unaffected), the view-distance scale of the
// chunk rings surviving a quality change, the 招き猫 collectible naming, and phone-safe quality
// (touch detection matrix, touch caps at a manual high, automatic level fallback + ceiling).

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

  // ---- phone-safe quality: detection, touch caps, automatic level fallback --------------------------
  const pq = await h.evalG((G) => {
    const Q = G.quality;
    const out = { touch: Q.touch };
    const q0 = Q.level;
    const auto0 = Q.auto;
    Q.resetAutoCeiling();
    // the smoke context is a touch phone (hasTouch + isMobile → pointer: coarse)
    out.detect = {};
    for (const g of ['', 'Apple GPU', 'Adreno (TM) 740', 'Adreno (TM) 830', 'Mali-G78', 'Mali-G715', 'Immortalis-G720', 'Samsung Xclipse 940', 'Adreno (TM) 650', 'Adreno (TM) 619', 'Mali-G57', 'Mali-G52', 'Mali-T880', 'PowerVR Rogue GE8320', 'ANGLE (SwiftShader)']) out.detect[g || '(none)'] = Q.detect(g, { mem: 8, cores: 8, ios: false });
    // memory-poor phones and the weak iOS classes never get medium; strong ones do
    out.poor = ['Adreno (TM) 740', 'Mali-G715', 'Immortalis-G720', 'Samsung Xclipse 940', ''].map((g) => Q.detect(g, { mem: 4, cores: 8, ios: false }));
    out.memUnknown = Q.detect('Adreno (TM) 740', { mem: 0, cores: 8, ios: false });
    out.ios = { weak: Q.detect('Apple GPU', { mem: 0, ios: true, iosStrong: false }), strong: Q.detect('Apple GPU', { mem: 0, ios: true, iosStrong: true }) };
    // a session that died at an automatic level lowers the next detection by one level
    G.debug.setQuality('medium');
    Q.autoLevel = true;
    out.crash = { ceiling: Q.noteCrash('test'), detect: Q.detect('Adreno (TM) 740', { mem: 8, cores: 8, ios: false }), again: Q.noteCrash('test', 'medium') };
    Q.resetAutoCeiling();
    // touch caps at a manual high; desktop values unchanged
    const keys = ['maxPixelRatio', 'shadowMapSize', 'npcCap', 'trafficCap', 'parkedCap', 'viewDistance', 'lod0Radius', 'lod1Radius', 'lod2Radius'];
    const read = () => {
      const o = {};
      for (const k of keys) o[k] = Q.get(k);
      return o;
    };
    G.debug.setQuality('medium');
    out.touchMed = read();
    G.debug.setQuality('high');
    out.touchHigh = read();
    out.touchLow = (G.debug.setQuality('low'), read());
    Q.setTouchProfile(false);
    out.deskLow = read();
    G.debug.setQuality('high');
    out.deskHigh = read();
    out.deskDetect = Q.detect('Adreno (TM) 740');
    Q.setTouchProfile(true);
    // automatic level fallback: synthetic CPU-bound 60 ms frames (the resolution cannot help)
    const ev = [];
    let clock = 0;
    const onQ = (e) => ev.push({ reason: e.reason, level: e.level, prev: e.prev, t: clock });
    G.events.on('quality:change', onQ);
    const feed = (n) => {
      for (let i = 0; i < n; i++) {
        clock += 60;
        Q.sampleFrame(60, 55);
      }
    };
    Q.auto = true;
    G.debug.setQuality('medium');
    Q.autoLevel = true;
    Q.setRenderScale(1, 'manual');
    feed(1500); // 90 s
    out.medium = { level: Q.level, steps: ev.filter((e) => e.reason === 'auto-level').map((e) => e.prev + '>' + e.level), ceiling: Q.autoCeiling, detect: Q.detect('Adreno (TM) 740', { mem: 8, cores: 8, ios: false }), scale: Q.renderScale };
    // high → medium → low: one step per cooldown, never raised
    Q.resetAutoCeiling();
    ev.length = 0;
    G.debug.setQuality('high');
    Q.autoLevel = true;
    Q.setRenderScale(1, 'manual');
    feed(1500);
    const st = ev.filter((e) => e.reason === 'auto-level');
    out.high = { level: Q.level, steps: st.map((e) => e.prev + '>' + e.level), gap: st.length > 1 ? st[1].t - st[0].t : 0, applied: ev.filter((e) => e.reason === 'detect').length };
    // fast frames never raise the level again
    for (let i = 0; i < 1200; i++) Q.sampleFrame(8, 4);
    out.afterFast = Q.level;
    // a manual choice disables the fallback
    ev.length = 0;
    G.debug.setQuality('medium');
    Q.setRenderScale(1, 'manual');
    feed(1500);
    out.manual = { level: Q.level, auto: Q.autoLevel, steps: ev.filter((e) => e.reason === 'auto-level').length };
    G.events.off('quality:change', onQ);
    Q.auto = auto0;
    Q.resetAutoCeiling();
    G.debug.setQuality(q0);
    Q.setRenderScale(1, 'manual');
    out.restored = { level: Q.level, ceiling: Q.autoCeiling, scale: Q.renderScale };
    return out;
  });
  h.log('phone quality ' + JSON.stringify(pq));
  const D = pq.detect;
  const want = { '(none)': 'medium', 'Apple GPU': 'medium', 'Adreno (TM) 740': 'medium', 'Adreno (TM) 830': 'medium', 'Mali-G78': 'medium', 'Mali-G715': 'medium', 'Immortalis-G720': 'medium', 'Samsung Xclipse 940': 'medium', 'Adreno (TM) 650': 'low', 'Adreno (TM) 619': 'low', 'Mali-G57': 'low', 'Mali-G52': 'low', 'Mali-T880': 'low', 'PowerVR Rogue GE8320': 'low', 'ANGLE (SwiftShader)': 'low' };
  // the empty GPU string depends on the context's cores / memory: never above medium
  const bad = Object.keys(want).filter((g) => (g === '(none)' ? D[g] !== 'medium' && D[g] !== 'low' : D[g] !== want[g]));
  h.assert(pq.touch === true, 'the touch smoke context uses the touch profile');
  h.assert(pq.poor.every((l) => l === 'low') && pq.memUnknown === 'medium', 'touch detect(): <= 4 GB reported → low whatever the GPU; unreported memory keeps the GPU tier (' + pq.poor.join() + ', ' + pq.memUnknown + ')');
  h.assert(pq.ios.weak === 'low' && pq.ios.strong === 'medium', 'iOS detect(): the 4 GB screen classes / old iOS → low, the strong classes → medium (' + JSON.stringify(pq.ios) + ')');
  h.assert(pq.crash.ceiling === 'low' && pq.crash.detect === 'low' && pq.crash.again === null, 'noteCrash() lowers the automatic ceiling one level, once (' + JSON.stringify(pq.crash) + ')');
  h.assert(bad.length === 0, 'touch detect(): flagship GPUs → medium, the rest → low, never high (' + bad.map((g) => g + '=' + D[g]).join(', ') + ')');
  const th = pq.touchHigh;
  const tm = pq.touchMed;
  h.assert(th.maxPixelRatio <= 1.5 && th.shadowMapSize <= 1024 && th.npcCap <= 22 && th.trafficCap <= 16 && th.parkedCap <= 20, 'touch caps at a manual high: pixel ratio, shadow map, crowd / traffic (' + JSON.stringify(th) + ')');
  h.assert(th.viewDistance <= 3800 && th.lod0Radius <= 240 && th.lod1Radius <= 760 && th.lod2Radius <= 3800 && th.lod0Radius === tm.lod0Radius, 'touch caps at a manual high: view distance and LOD rings <= medium (' + JSON.stringify(th) + ')');
  h.assert(JSON.stringify(pq.touchLow) === JSON.stringify(pq.deskLow), 'the touch profile never goes below the low preset');
  h.assert(pq.deskHigh.maxPixelRatio === 2 && pq.deskHigh.shadowMapSize === 2048 && pq.deskHigh.npcCap === 32 && pq.deskHigh.lod2Radius === 4500 && pq.deskDetect === 'high', 'desktop presets and detection unchanged (' + JSON.stringify(pq.deskHigh) + ', ' + pq.deskDetect + ')');
  h.assert(pq.medium.level === 'low' && pq.medium.steps.length === 1 && pq.medium.steps[0] === 'medium>low', 'sustained slow frames at the lowest render scale step medium → low exactly once (' + JSON.stringify(pq.medium) + ')');
  h.assert(pq.medium.ceiling === 'low' && pq.medium.detect === 'low', 'the reached level is remembered as the ceiling of detect() (' + pq.medium.ceiling + ', ' + pq.medium.detect + ')');
  h.assert(pq.high.steps.join() === 'high>medium,medium>low' && pq.high.gap >= 20000 && pq.high.applied === 2, 'high → medium → low with >= 20 s between steps, each applied as a detection (' + JSON.stringify(pq.high) + ')');
  h.assert(pq.afterFast === 'low', 'fast frames never raise the level automatically (' + pq.afterFast + ')');
  h.assert(pq.manual.level === 'medium' && pq.manual.auto === false && pq.manual.steps === 0, 'a manual level choice disables the fallback (' + JSON.stringify(pq.manual) + ')');
  h.assert(pq.restored.ceiling === null, 'resetAutoCeiling() forgets the ceiling');

  // ---- lost WebGL context: notice with a reload button, loop suspended, error recorded --------------
  h.expectProblem(/WebGL context lost/);
  const cl = await h.evalG((G) => {
    const out = {};
    const canvas = G.renderer.canvas;
    const fatal = document.getElementById('fatal');
    const before = G.debug.errors.length;
    const ev = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(ev);
    out.prevented = ev.defaultPrevented;
    out.lost = G.renderer.contextLost;
    out.suspended = G.suspended.has('contextlost');
    out.shown = !!fatal && fatal.style.display === 'flex';
    out.title = fatal ? document.getElementById('fatal-title').textContent : '';
    out.button = fatal ? document.getElementById('fatal-reload').textContent : '';
    out.reported = G.debug.errors.slice(before).some((e) => /context lost/i.test(e.msg) && /renderer/.test(e.system));
    // (a synthetic event: the real context is intact, so the restore resumes without a reload)
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    out.resumed = !G.renderer.contextLost && !G.suspended.has('contextlost');
    out.hidden = !!fatal && fatal.style.display === 'none';
    out.needsReload = G.renderer.contextNeedsReload;
    out.released = G.geomem.released;
    G.debug.clearErrors(/context lost/i);
    return out;
  });
  h.log('context loss ' + JSON.stringify(cl));
  h.assert(cl.prevented && cl.lost && cl.suspended, 'a lost WebGL context is caught and suspends the loop (' + JSON.stringify(cl) + ')');
  h.assert(cl.shown && /停止/.test(cl.title) && cl.button === '再読み込み', 'the context-lost notice is shown in Japanese with a 再読み込み button (' + cl.title + ' / ' + cl.button + ')');
  h.assert(cl.reported, 'the context loss is recorded in G.debug.errors');
  h.assert(cl.resumed && cl.hidden, 'a restored context that lost nothing resumes the game and hides the notice');
  await h.advance(0.2);

  // ---- collectible naming ------------------------------------------------------------------------
  const nm = await h.evalG((G) => {
    const def = G.inventory.itemDefs ? G.inventory.itemDefs.collectible : null;
    const ach = G.stats && G.stats.ACHIEVEMENTS ? G.stats.ACHIEVEMENTS.find((x) => x.id === 'treasure') : null;
    return { def: def ? def.name : null, ach: ach ? ach.desc : null };
  });
  h.log('naming ' + JSON.stringify(nm));
  h.assert(nm.def === '招き猫' && (nm.ach === null || /招き猫/.test(nm.ach)), 'the collectible is called 招き猫 (' + JSON.stringify(nm) + ')');
};
