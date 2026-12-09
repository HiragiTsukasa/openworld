// Character module scenario (ARCHITECTURE §9): 40 procedural humans from every preset, determinism,
// draw-call / triangle budgets, every animation state and one-shot, IK, upper-body layers, seats,
// ragdoll, LOD, live outfit / appearance changes, attachments, disposal (no cache leaks) and the
// per-character update budget.

export const timeout = 300;

const CORE_STATES = ('idle walk run sprint crouch crouchWalk jump fall land climb vault swim swimIdle dive sit drive ride punch kick ' +
  'aim1h aim2h shoot reload throw carry push hit stagger die lie getUp handsUp cower flee talk phone smoke lean cheer wave point ' +
  'dance1 dance2 dance3 parachute glide skydive jetpack grapple ragdoll').split(' ');
const CORE_PRESETS = ('player civilian_m civilian_f business_m business_f student_m student_f civilian_old tourist beachgoer police swat ' +
  'soldier medic firefighter gang_a gang_b worker chef pilot').split(' ');

export default async (page, h) => {
  // ---- catalog --------------------------------------------------------------------------------------
  const cat = await h.evalG((G) => {
    const C = G.characters;
    return {
      presets: Object.keys(C.CHARACTER_PRESETS),
      states: C.CHARACTER_STATES.slice(),
      oneShots: C.oneShots.slice(),
      seats: C.seats.slice(),
      hair: C.catalog.hair.length,
      hats: C.catalog.hat.length,
      tops: C.catalog.top,
      civ: C.civilianPresets.length,
      presetFor: C.presetFor({ district: 'downtown', wealth: 0.6, hour: 12 }, 7),
      fns: ['create', 'createCharacter', 'resolveAppearance', 'presetFor', 'stats'].filter((k) => typeof C[k] !== 'function'),
    };
  });
  for (const p of CORE_PRESETS) h.assert(cat.presets.includes(p), 'preset "' + p + '" exists');
  for (const s of CORE_STATES) h.assert(cat.states.includes(s), 'state "' + s + '" exists');
  h.assert(cat.fns.length === 0, 'system functions exist (' + cat.fns.join(',') + ')');
  h.assert(cat.hair >= 12 && cat.hats >= 8, 'hair styles ' + cat.hair + ' / hats ' + cat.hats);
  for (const t of ['kimono', 'swimsuit', 'police', 'suit', 'sailor']) h.assert(cat.tops.includes(t), 'top "' + t + '" exists');
  h.assert(cat.oneShots.length >= 10 && cat.seats.includes('car') && cat.seats.includes('bicycle'), 'one-shots / seats listed');
  h.assert(cat.presets.includes(cat.presetFor) && cat.civ >= 8, 'presetFor → ' + cat.presetFor);

  // ---- 40 characters: determinism, draw calls, triangles ---------------------------------------
  const crowd = await h.evalG((G) => {
    const C = G.characters;
    const out = { bad: [], base: C.stats(), live0: C.count };
    const names = Object.keys(C.CHARACTER_PRESETS);
    const p0 = G.player && G.player.pos ? G.player.pos : { x: 0, y: 0, z: 0 };
    const list = [];
    window.__chars = list;
    let tris0 = 0;
    let maxTris = 0;
    for (let i = 0; i < 40; i++) {
      const ch = C.create({ preset: names[i % names.length], seed: 1000 + i * 7 });
      ch.group.position.set(p0.x + ((i % 8) - 3.5) * 1.1, p0.y || 0, p0.z + 3 + Math.floor(i / 8) * 1.2);
      G.scene.add(ch.group);
      ch.setLOD(0);
      list.push(ch);
      let meshes = 0;
      ch.group.traverse((o) => {
        if (o.isMesh) meshes++;
      });
      if (meshes < 1 || meshes > 3) out.bad.push(names[i % names.length] + ' meshes ' + meshes);
      tris0 += ch.tris;
      maxTris = Math.max(maxTris, ch.tris);
      if (!(ch.height > 1.3 && ch.height < 2.2) || !(ch.radius > 0.15 && ch.radius < 0.6)) out.bad.push('size ' + ch.height + ' ' + ch.radius);
    }
    out.avgTris = Math.round(tris0 / 40);
    out.maxTris = maxTris;
    // determinism: same preset + seed → same appearance and geometry
    const a = C.create({ preset: 'civilian_f', seed: 4242 });
    const b = C.create({ preset: 'civilian_f', seed: 4242 });
    out.same = JSON.stringify(a.getAppearance()) === JSON.stringify(b.getAppearance()) && a.tris === b.tris;
    const looks = new Set();
    for (let s = 0; s < 8; s++) looks.add(JSON.stringify(C.resolveAppearance({ preset: 'civilian_m', seed: s })));
    out.variety = looks.size;
    a.dispose();
    b.dispose();
    out.live = C.count;
    return out;
  });
  h.log('crowd: avg tris ' + crowd.avgTris + ', max ' + crowd.maxTris + ', live ' + crowd.live);
  h.assert(crowd.bad.length === 0, 'every character is 1..3 draw calls with sane size (' + crowd.bad.slice(0, 4).join('; ') + ')');
  h.assert(crowd.avgTris <= 2900 && crowd.maxTris <= 3400, 'LOD0 triangle budget (avg ' + crowd.avgTris + ', max ' + crowd.maxTris + ')');
  h.assert(crowd.same, 'same preset + seed → identical character');
  h.assert(crowd.variety >= 6, 'different seeds vary (' + crowd.variety + '/8)');
  h.assert(crowd.live === crowd.live0 + 40, 'live count tracks creation');

  // ---- every state, unknown state fallback ---------------------------------------------------------
  const st = await h.evalG((G, CORE) => {
    const C = G.characters;
    const list = window.__chars;
    const out = { bad: [], fallback: null };
    const v = list[0].group.position.clone();
    for (let k = 0; k < 3; k++) {
      const ch = list[k];
      ch.alwaysUpdate = true;
      for (const s of C.CHARACTER_STATES) {
        ch.setState(s, { fade: 0.1, speed: s === 'run' ? 3.5 : 1.2 });
        for (let i = 0; i < 14; i++) ch.update(1 / 60);
        if (ch.state !== s) out.bad.push(s + ' → ' + ch.state);
        ch.bone('head').getWorldPosition(v);
        const dy = v.y - ch.group.position.y;
        if (!Number.isFinite(v.x + v.y + v.z) || dy < -0.6 || dy > 2.6) out.bad.push(s + ' head ' + dy.toFixed(2));
      }
    }
    list[0].setState('definitely_not_a_state');
    out.fallback = list[0].state;
    list[0].state = 'walk';
    out.setter = list[0].state;
    return out;
  }, CORE_STATES);
  h.assert(st.bad.length === 0, 'every state evaluates with a sane pose (' + st.bad.slice(0, 5).join('; ') + ')');
  h.assert(st.fallback === 'idle', 'unknown state falls back to idle (got ' + st.fallback + ')');
  h.assert(st.setter === 'walk', 'state setter works');

  // ---- one-shots: onDone always fires ------------------------------------------------------------
  const os = await h.evalG((G) => {
    const C = G.characters;
    const ch = window.__chars[1];
    ch.setState('idle', { fade: 0 });
    const names = C.oneShots.concat(['no_such_action']);
    const missing = [];
    let busySeen = 0;
    for (const n of names) {
      let done = false;
      ch.playOneShot(n, { onDone: () => (done = true) });
      if (ch.busy && ch.oneShot === n) busySeen++;
      for (let i = 0; i < 240 && !done; i++) ch.update(1 / 30);
      if (!done || ch.busy) missing.push(n);
    }
    // duration override + direction
    let t = 0;
    let fired = false;
    ch.playOneShot('hit', { duration: 0.5, dir: { x: 1, y: 0, z: 0 }, onDone: () => (fired = true) });
    while (!fired && t < 2) {
      ch.update(1 / 60);
      t += 1 / 60;
    }
    return { missing, busySeen, n: names.length, t, fired };
  });
  h.assert(os.missing.length === 0, 'every one-shot completes and calls onDone (' + os.missing.join(',') + ')');
  h.assert(os.busySeen >= os.n - 1, 'busy / oneShot report the playing action');
  h.assert(os.fired && Math.abs(os.t - 0.5) < 0.1, 'duration override honoured (' + os.t.toFixed(2) + ' s)');

  // ---- IK, upper layers, look-at, expressions, recoil, seats, ragdoll ----------------------------
  const ik = await h.evalG((G) => {
    const ch = window.__chars[2];
    const out = {};
    ch.setState('idle', { fade: 0 });
    ch.group.rotation.y = 0;
    ch.group.updateMatrixWorld(true);
    const target = new ch.group.constructor();
    G.scene.add(target);
    target.position.copy(ch.group.position).add({ x: -0.22, y: 1.15 * (ch.height / 1.75), z: 0.38 });
    target.updateMatrixWorld(true);
    ch.setIK('handR', target, 1);
    for (let i = 0; i < 40; i++) ch.update(1 / 60);
    const hand = ch.bone('handR');
    const p = ch.group.position.clone();
    hand.getWorldPosition(p);
    out.ikErr = p.distanceTo(target.position);
    ch.setIK('handR', null);
    for (let i = 0; i < 40; i++) ch.update(1 / 60);
    hand.getWorldPosition(p);
    out.released = p.distanceTo(target.position);
    G.scene.remove(target);
    // foot IK
    const ft = ch.group.position.clone().add({ x: 0.12, y: 0.35, z: 0.25 });
    ch.setIK('footL', ft, 1);
    for (let i = 0; i < 40; i++) ch.update(1 / 60);
    ch.bone('footL').getWorldPosition(p);
    out.footErr = p.distanceTo(ft);
    ch.setIK('footL', null);
    // upper layer while walking, aim, recoil, look-at, expressions
    ch.setState('walk', { speed: 1.4 });
    ch.setUpper('aim2h');
    ch.setParams({ aimPitch: 0.3, aimYaw: 0.2, move: [0.5, 1], lookAt: ft });
    ch.recoil(1);
    ch.setExpression('smile', 1);
    ch.blink();
    let finite = true;
    for (let i = 0; i < 60; i++) {
      ch.group.position.z += 1.4 / 60;
      ch.update(1 / 60);
    }
    ch.bone('handL').getWorldPosition(p);
    finite = finite && Number.isFinite(p.x + p.y + p.z);
    ch.setUpper(null);
    ch.setParams({ move: null, lookAt: null });
    ch.setExpression(null);
    // seats without a vehicle (explicit seat type)
    out.seatBad = [];
    for (const s of G.characters.seats) {
      ch.setState(s === 'passenger' || s === 'sit' ? 'sit' : s === 'motorcycle' || s === 'scooter' || s === 'bicycle' || s === 'bike' || s === 'jetski' || s === 'horse' ? 'ride' : 'drive', { seat: s, speed: 3 });
      for (let i = 0; i < 20; i++) ch.update(1 / 60);
      ch.bone('hips').getWorldPosition(p);
      const hy = p.y - ch.group.position.y;
      if (!(hy > 0.05 && hy < 1.4)) out.seatBad.push(s + ' ' + hy.toFixed(2));
    }
    ch.setParams({ seat: null });
    // ragdoll with tumble + velocity
    ch.setState('ragdoll', { tumble: 1, velocity: ch.group.position.clone().set(0, -3, 2) });
    for (let i = 0; i < 30; i++) ch.update(1 / 60);
    ch.setPoseFromRagdoll({ tumble: 0.3 });
    ch.ragdollPose(0.5);
    ch.bone('chest').getWorldPosition(p);
    finite = finite && Number.isFinite(p.x + p.y + p.z);
    out.finite = finite;
    out.ragdoll = ch.state;
    ch.setState('idle', { fade: 0 });
    // attach / detach
    const prop = new ch.group.constructor();
    ch.attach(prop, 'handR');
    out.attached = prop.parent === ch.bone('handR');
    ch.detach(prop);
    out.detached = prop.parent === null;
    out.anchors = ['head', 'chest', 'hips', 'handR', 'handL', 'footR', 'footL', 'spine', 'back', 'root'].filter((n) => !ch.bone(n)).length;
    return out;
  });
  h.log('ik: hand err ' + ik.ikErr.toFixed(3) + ' m, foot err ' + ik.footErr.toFixed(3) + ' m');
  h.assert(ik.ikErr < 0.06, 'hand IK reaches its target (' + ik.ikErr.toFixed(3) + ' m)');
  h.assert(ik.released > 0.1, 'releasing IK returns the arm to the animation');
  h.assert(ik.footErr < 0.08, 'foot IK reaches its target (' + ik.footErr.toFixed(3) + ' m)');
  h.assert(ik.seatBad.length === 0, 'every seat type places the hips sensibly (' + ik.seatBad.join(',') + ')');
  h.assert(ik.finite && ik.ragdoll === 'ragdoll', 'upper layers, recoil, look-at and ragdoll stay finite');
  h.assert(ik.attached && ik.detached && ik.anchors === 0, 'bone anchors, attach / detach');

  // ---- gadget rides (skates / hoverboard / drone pilot) and the surrender pose ---------------------
  const gad = await h.evalG((G) => {
    const ch = window.__chars[2];
    const THREE = G.renderer.THREE;
    const k = ch.height / 1.75;
    const out = { seats: ['skate', 'hoverboard', 'dronePilot'].filter((s) => G.characters.seats.includes(s)), poses: {} };
    ch.group.rotation.y = 0;
    const at = (n) => {
      ch.group.updateMatrixWorld(true);
      const w = new THREE.Vector3();
      ch.bone(n).getWorldPosition(w);
      return w.sub(ch.group.position).divideScalar(k);
    };
    ch.setState('idle', { fade: 0 });
    for (let i = 0; i < 20; i++) ch.update(1 / 60);
    const idleHips = at('hips').y;
    let finite = true;
    for (const seat of out.seats) {
      ch.setState('ride', { seat, speed: seat === 'skate' ? 8 : 0, fade: 0 });
      let x0 = Infinity;
      let x1 = -Infinity;
      for (let i = 0; i < 90; i++) {
        ch.update(1 / 60);
        const fl = at('footL');
        x0 = Math.min(x0, fl.x);
        x1 = Math.max(x1, fl.x);
      }
      const hp = at('hips');
      const fl = at('footL');
      const fr = at('footR');
      const hl = at('handL');
      const hr = at('handR');
      finite = finite && [hp, fl, fr, hl, hr].every((v) => Number.isFinite(v.x + v.y + v.z));
      out.poses[seat] = {
        state: ch.state, hipsDrop: +(idleHips - hp.y).toFixed(3), stroke: +(x1 - x0).toFixed(3),
        feetDz: +Math.abs(fl.z - fr.z).toFixed(3), feetDx: +Math.abs(fl.x - fr.x).toFixed(3),
        handsGap: +hl.distanceTo(hr).toFixed(3), handsZ: +Math.min(hl.z, hr.z).toFixed(3), handsY: +((hl.y + hr.y) / 2).toFixed(3),
      };
    }
    ch.setParams({ seat: null, speed: 0 });
    // handsUp: hands above the head, elbows bent (not a T-pose)
    ch.setState('handsUp', { fade: 0 });
    for (let i = 0; i < 30; i++) ch.update(1 / 60);
    const head = at('head');
    const hu = {};
    for (const s of ['L', 'R']) {
      const ua = at('upperArm' + s);
      const la = at('lowerArm' + s);
      const hd = at('hand' + s);
      hu[s] = { above: +(hd.y - head.y).toFixed(3), elbow: Math.round(la.clone().sub(ua).angleTo(hd.clone().sub(la)) * 57.2958), out: +Math.abs(hd.x).toFixed(3) };
    }
    out.handsUp = hu;
    out.finite = finite;
    ch.setState('idle', { fade: 0 });
    for (let i = 0; i < 10; i++) ch.update(1 / 60);
    return out;
  });
  h.log('gadget rides: ' + JSON.stringify(gad));
  h.assert(gad.seats.length === 3 && gad.finite, 'gadget ride poses skate / hoverboard / dronePilot exist and stay finite (' + gad.seats.join(',') + ')');
  {
    const P = gad.poses;
    if (P.skate) h.assert(P.skate.state === 'ride' && P.skate.hipsDrop > 0.05 && P.skate.stroke > 0.12, 'skate: crouched stride, the feet push out to the side (' + JSON.stringify(P.skate) + ')');
    if (P.hoverboard) h.assert(P.hoverboard.feetDz > 0.35 && P.hoverboard.feetDx < 0.25 && P.hoverboard.hipsDrop > 0.05, 'hoverboard: sideways stance, feet along the deck, knees bent (' + JSON.stringify(P.hoverboard) + ')');
    if (P.dronePilot) h.assert(P.dronePilot.handsGap < 0.35 && P.dronePilot.handsZ > 0.12 && P.dronePilot.handsY > 0.85 && P.dronePilot.handsY < 1.3, 'drone pilot: both hands on a controller in front of the belly (' + JSON.stringify(P.dronePilot) + ')');
    for (const s of ['L', 'R']) {
      const a = gad.handsUp[s];
      h.assert(a.above > 0.15 && a.elbow >= 25 && a.elbow <= 120, 'handsUp ' + s + ': hand above the head with a bent elbow, not a T-pose (' + JSON.stringify(a) + ')');
    }
  }

  // ---- LOD, outfits, appearance ------------------------------------------------------------------
  const lod = await h.evalG((G) => {
    const ch = window.__chars[3];
    const out = {};
    const t = [];
    for (const l of [0, 1, 2]) {
      ch.setLOD(l);
      ch.update(1 / 60);
      t.push([ch.lod, ch.tris]);
    }
    out.t = t;
    ch.setLOD(null);
    ch.setLOD(0);
    const before = ch.tris;
    ch.setOutfit({ top: { type: 'kimono', color: 0x2244aa }, bottom: { type: 'robe' }, hat: { type: 'straw' }, glasses: { type: 'round' } });
    let app = ch.getAppearance();
    out.outfit = app.outfit.top.type + '/' + (app.outfit.hat && app.outfit.hat.type);
    out.trisChanged = ch.tris !== before;
    ch.setOutfit({ top: { type: 'no_such_top' }, hat: null });
    ch.setAppearance({ gender: 'f', age: 'old', build: 'heavy', hair: { style: 'bun', color: 0xdddddd }, skin: 0x8a5a3a });
    app = ch.getAppearance();
    out.app = [app.gender, app.age, app.build, app.hair.style].join('/');
    ch.setAppearance({ preset: 'firefighter', seed: 3 });
    out.preset = ch.getAppearance().preset;
    for (let i = 0; i < 5; i++) ch.update(1 / 60);
    let meshes = 0;
    ch.group.traverse((o) => {
      if (o.isMesh) meshes++;
    });
    out.meshes = meshes;
    // hidden characters skip their pose; LOD 2 updates at a reduced rate
    const C = G.characters;
    const s0 = C.stats().skipped;
    ch.setVisible(false);
    for (let i = 0; i < 6; i++) ch.update(1 / 60);
    ch.setVisible(true);
    const s1 = C.stats().skipped;
    ch.setLOD(2);
    ch.alwaysUpdate = false;
    for (let i = 0; i < 9; i++) ch.update(1 / 60);
    out.skipHidden = s1 - s0;
    out.skipLod2 = C.stats().skipped - s1;
    return out;
  });
  h.log('lod: ' + JSON.stringify(lod.t));
  h.assert(lod.t[0][0] === 0 && lod.t[1][0] === 1 && lod.t[2][0] === 2, 'setLOD switches levels');
  h.assert(lod.t[0][1] > lod.t[1][1] && lod.t[1][1] > lod.t[2][1], 'triangles fall with LOD');
  h.assert(lod.t[1][1] <= 1000 && lod.t[2][1] <= 600, 'LOD1 / LOD2 budgets (' + lod.t[1][1] + ' / ' + lod.t[2][1] + ')');
  h.assert(lod.outfit === 'kimono/straw' && lod.trisChanged, 'setOutfit rebuilds the garments (' + lod.outfit + ')');
  h.assert(lod.app === 'f/old/heavy/bun', 'setAppearance merges (' + lod.app + ')');
  h.assert(lod.preset === 'firefighter' && lod.meshes >= 1 && lod.meshes <= 3, 'preset swap keeps 1..3 draw calls');
  h.assert(lod.skipHidden === 6, 'hidden characters skip their pose (' + lod.skipHidden + ')');
  h.assert(lod.skipLod2 >= 5, 'LOD 2 updates at a reduced rate (' + lod.skipLod2 + ' skipped of 9)');

  // ---- update budget -----------------------------------------------------------------------------
  const perf = await h.evalG((G) => {
    const list = window.__chars;
    const states = ['idle', 'walk', 'run', 'talk', 'phone', 'sit', 'aim2h', 'dance1'];
    for (let i = 0; i < list.length; i++) {
      const ch = list[i];
      ch.alwaysUpdate = true;
      ch.setLOD(i % 4 === 3 ? 1 : 0);
      ch.setState(states[i % states.length], { speed: 1.4, fade: 0 });
      if (i % 5 === 0) ch.setIK('handL', ch.group.position.clone().add({ x: 0.2, y: 1.1, z: 0.35 }), 1);
    }
    for (let f = 0; f < 20; f++) for (const ch of list) ch.update(1 / 60);
    const N = 120;
    const t0 = performance.now();
    for (let f = 0; f < N; f++) {
      for (const ch of list) {
        if (ch.state === 'walk' || ch.state === 'run') ch.group.position.z += 1.4 / 60;
        ch.update(1 / 60);
      }
    }
    const ms = (performance.now() - t0) / (N * list.length);
    return { ms, avgMs: G.characters.stats().avgMs };
  });
  h.log('update: ' + perf.ms.toFixed(4) + ' ms per character update (system avg ' + perf.avgMs + ' ms)');
  h.assert(perf.ms < 0.15, 'per-character update budget (' + perf.ms.toFixed(4) + ' ms)');

  // ---- render a frame with the crowd, then dispose: caches return to baseline ----------------------
  await h.advance(0.2);
  const end = await h.evalG((G) => {
    const C = G.characters;
    const list = window.__chars;
    for (const ch of list) ch.dispose();
    list[0].dispose();
    list[0].update(1 / 60);
    window.__chars = null;
    const s = C.stats();
    return { live: C.count, geoRefs: s.geometry.refs, atlasRefs: s.atlas.refs, geoEntries: s.geometry.entries, atlasEntries: s.atlas.entries };
  });
  h.assert(end.live === crowd.live0, 'dispose removes characters (live ' + end.live + ')');
  h.assert(end.geoRefs === crowd.base.geometry.refs && end.atlasRefs === crowd.base.atlas.refs, 'geometry / atlas references return to baseline');
  h.assert(end.geoEntries <= 24 + crowd.base.geometry.entries && end.atlasEntries <= 6 + crowd.base.atlas.entries, 'idle caches are bounded (' + end.geoEntries + ' geometries, ' + end.atlasEntries + ' atlases)');
};
