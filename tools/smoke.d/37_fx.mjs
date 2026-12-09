// FX module scenario (particles / decals / composite effects): every §17 preset emits, unknown
// presets are ignored with a single warning, emitter lifecycle (stop / duration / follow / dead
// target), pool caps (sprites, debris, decal ring, skid vertex budget), a 2000+ particle burst
// costs ≤ 3 extra draw calls, composites (explosion, impacts, attachments, trails, tracers),
// pooled lights, shake trauma decay and the slow-motion tween. One screenshot (shots/fx-burst).

export const timeout = 240;

const REQUIRED = ('smoke smoke_black fire spark dust dirt debris glass splash spray ripple blood muzzle explosion tire_smoke exhaust steam leaf money ' +
  'confetti snow_puff bubbles water_jet flame_jet ember shell feather paint heal electric wood concrete sand rain_splash').split(' ');

export default async (page, h) => {
  await h.evalG((G) => {
    const p = G.player.pos;
    G.debug.cam(p.x, p.y + 6, p.z + 14, p.x, p.y + 1, p.z);
  });
  await h.settle(20000);

  // ---- API + presets -------------------------------------------------------------------------------
  const api = await h.evalG((G, REQ) => {
    const out = { missing: [], bad: [] };
    const need = (obj, name, list) => {
      for (const k of list) if (!obj || obj[k] === undefined || obj[k] === null) out.missing.push(name + '.' + k);
    };
    need(G.particles, 'particles', ['emit', 'emitter', 'clear', 'configure', 'stats', 'preset', 'presets', 'count', 'emitterCount']);
    need(G.decals, 'decals', ['add', 'skid', 'skidEnd', 'clear', 'stats', 'count', 'capacity', 'skidQuads', 'skidBudget']);
    need(G.fx, 'fx', ['explosion', 'impact', 'shake', 'flash', 'slowmo', 'trail', 'lightFlash', 'attachFire', 'attachSmoke', 'attachSparks', 'splash',
      'dustPuff', 'bloodHit', 'glassShatter', 'tracer', 'muzzleFlash', 'stats', 'clear', 'shakeOffset', 'shakeRot']);
    const P = G.particles;
    out.atlas = P.atlasReady && G.decals.atlasReady;
    out.missingPresets = REQ.filter((n) => !P.presets.includes(n));
    const p = G.player.pos;
    const pos = { x: p.x, y: p.y + 1.2, z: p.z + 3 };
    P.clear();
    for (const n of P.presets) if (P.emit(n, pos, { dir: { x: 0, y: 1, z: 0 } }) !== true) out.bad.push(n);
    G.debug.advance(0.1, { render: true });
    out.live = P.count;
    // unknown preset: ignored, warns once
    const warn = console.warn;
    let warns = 0;
    console.warn = (...a) => {
      if (String(a[0]).includes('zz_nope')) warns++;
    };
    try {
      out.unknown = [P.emit('zz_nope', pos), P.emit('zz_nope', pos), P.emitter('zz_nope', { pos }).alive];
    } finally {
      console.warn = warn;
    }
    out.warns = warns;
    out.badArgs = [P.emit('smoke', null), P.emit('smoke', { x: NaN, y: 0, z: 0 })];
    P.clear();
    return out;
  }, REQUIRED);
  h.assert(api.missing.length === 0, 'missing fx API: ' + api.missing.join(', '));
  h.assert(api.atlas, 'particle / decal atlases not generated after settle');
  h.assert(api.missingPresets.length === 0, 'missing §17 presets: ' + api.missingPresets.join(', '));
  h.assert(api.bad.length === 0, 'presets that did not emit: ' + api.bad.join(', '));
  h.assert(api.live > 100, 'emitting every preset left only ' + api.live + ' live particles');
  h.assert(api.unknown.every((v) => v === false) && api.warns === 1, 'unknown preset must be ignored with one warning: ' + JSON.stringify(api.unknown) + ' warns ' + api.warns);
  h.assert(api.badArgs.every((v) => v === false), 'emit with a bad position must return false');

  // ---- emitter lifecycle ---------------------------------------------------------------------------
  const em = await h.evalG((G) => {
    const P = G.particles;
    const out = {};
    const p = G.player.pos;
    const pos = { x: p.x + 2, y: p.y + 0.5, z: p.z + 2 };
    P.clear();
    const e1 = P.emitter('smoke', { pos, rate: 40 });
    const e2 = P.emitter('steam', { pos, rate: 20, duration: 0.3 });
    const target = { pos: new G.renderer.THREE.Vector3(pos.x, pos.y, pos.z), alive: true };
    const e3 = P.emitter('exhaust', { follow: target, offset: { x: 0, y: 0.5, z: 0 }, rate: 20 });
    out.n0 = P.emitterCount;
    G.debug.advance(0.5, { render: false });
    out.live = P.count;
    out.e2dead = e2.alive === false;
    target.pos.x += 5;
    G.debug.advance(0.05, { render: false });
    out.follow = Math.abs(e3.pos.x - (target.pos.x)) < 1e-3 && Math.abs(e3.pos.y - (target.pos.y + 0.5)) < 1e-3;
    target.alive = false;
    G.debug.advance(0.05, { render: false });
    out.e3dead = e3.alive === false;
    e1.stop();
    G.debug.advance(0.05, { render: false });
    out.e1dead = e1.alive === false && e1.active === false;
    out.n1 = P.emitterCount;
    // a far emitter is distance-culled (spawns nothing)
    P.clear();
    const far = P.emitter('smoke', { pos: { x: p.x + 3000, y: p.y, z: p.z }, rate: 60 });
    G.debug.advance(0.5, { render: false });
    out.farLive = P.count;
    far.stop();
    P.clear();
    return out;
  });
  h.assert(em.n0 === 3 && em.live > 10, 'emitters did not spawn: ' + JSON.stringify(em));
  h.assert(em.e2dead && em.e3dead && em.e1dead && em.n1 === 0, 'emitter lifecycle (duration / dead follow target / stop): ' + JSON.stringify(em));
  h.assert(em.follow, 'emitter did not follow its target (with offset)');
  h.assert(em.farLive === 0, 'emitter 3 km away was not distance-culled (' + em.farLive + ' particles)');

  // ---- caps + 2000+ particle burst draw-call cost ----------------------------------------------------
  const burst = await h.evalG((G) => {
    const P = G.particles;
    const out = {};
    const p = G.player.pos;
    P.clear();
    G.fx.clear();
    G.decals.clear();
    G.debug.cam(p.x, p.y + 5, p.z + 16, p.x, p.y + 1.5, p.z);
    G.debug.advance(0.05, { render: true });
    G.debug.render();
    out.dc0 = G.renderer.info().drawCalls;
    P.configure({ cap: 4000 });
    const st0 = P.stats();
    out.caps = st0.caps;
    // flood the pools well past their caps
    for (let i = 0; i < 160; i++) {
      const pos = { x: p.x + (Math.random() - 0.5) * 10, y: p.y + 1 + Math.random() * 3, z: p.z + (Math.random() - 0.5) * 6 };
      P.emit(i % 3 === 0 ? 'spark' : i % 3 === 1 ? 'dust' : 'smoke', pos, { count: 40, scale: 1.2 });
      if (i % 4 === 0) P.emit('debris', pos, { count: 6 });
    }
    G.debug.advance(1 / 60, { render: false });
    G.debug.render();
    const st = P.stats();
    out.st = st;
    out.live = st.soft + st.glow;
    out.dc1 = G.renderer.info().drawCalls;
    out.capsOk = st.soft <= st.caps.soft && st.glow <= st.caps.glow && st.debris <= st.caps.debris;
    // per-frame cost of the full pools (CPU, update only)
    const t0 = performance.now();
    for (let i = 0; i < 30; i++) G.debug.advance(1 / 60, { render: false });
    out.msPerFrame = (performance.now() - t0) / 30;
    return out;
  });
  await h.shot('fx-burst');
  h.assert(burst.capsOk, 'pool caps exceeded: ' + JSON.stringify(burst.st));
  h.assert(burst.live >= 2000, 'burst did not reach 2000 live particles: ' + burst.live);
  h.assert(burst.dc1 - burst.dc0 <= 3, 'particles cost ' + (burst.dc1 - burst.dc0) + ' draw calls (> 3) for ' + burst.live + ' live');
  h.assert(burst.st.meshes <= 3, 'more than 3 particle meshes visible: ' + burst.st.meshes);

  // ---- decals: ring cap + skid vertex budget ---------------------------------------------------------
  const dec = await h.evalG((G) => {
    const D = G.decals;
    const out = {};
    const p = G.player.pos;
    D.clear();
    const cap = D.capacity;
    const first = D.add('bullet', { x: p.x, y: p.y + 1, z: p.z + 2 }, { x: 0, y: 0, z: 1 }, 0.1, { exact: true });
    for (let i = 0; i < cap + 20; i++) D.add(i % 2 ? 'blood' : 'bullet', { x: p.x + (i % 20) * 0.3, y: p.y + 1 + ((i / 20) | 0) * 0.05, z: p.z + 2 }, { x: 0, y: 0, z: 1 }, 0.2, { exact: true });
    out.cap = cap;
    out.count = D.count;
    out.firstDead = first.alive === false;
    out.unknown = D.add('zz_nope', p, null, 1).alive;
    const h2 = D.add('paint', { x: p.x, y: p.y + 1, z: p.z + 2 }, { x: 0, y: 0, z: 1 }, 0.5, { exact: true, color: 0x33ccff });
    h2.remove();
    out.removed = h2.alive === false;
    // skids: four wheels driving a long curve → bounded quad budget
    const budget = D.skidBudget;
    for (let i = 0; i < 2500; i++) {
      const a = i * 0.01;
      for (let w = 0; w < 4; w++) {
        const x = p.x + Math.cos(a) * (30 + w) ;
        const z = p.z + Math.sin(a) * (30 + w);
        D.skid('car' + w, { x, y: G.world.groundAt(x, z), z }, 0.22, 1);
      }
      if (i % 200 === 199) for (let w = 0; w < 4; w++) D.skidEnd('car' + w);
    }
    out.budget = budget;
    out.skidQuads = D.skidQuads;
    out.strips = D.stats().strips;
    for (let w = 0; w < 4; w++) D.skidEnd('car' + w);
    G.debug.advance(0.1, { render: true });
    D.clear();
    out.cleared = D.count === 0 && D.skidQuads === 0;
    return out;
  });
  h.assert(dec.count <= dec.cap && dec.count >= dec.cap - 2, 'decal ring cap: ' + dec.count + ' / ' + dec.cap);
  h.assert(dec.firstDead, 'oldest decal was not recycled when the ring wrapped');
  h.assert(dec.unknown === false && dec.removed, 'unknown decal kind / handle.remove');
  h.assert(dec.skidQuads > 0 && dec.skidQuads <= dec.budget, 'skid quads ' + dec.skidQuads + ' outside budget ' + dec.budget);
  h.assert(dec.cleared, 'decals.clear did not empty decals + skids');

  // ---- composites --------------------------------------------------------------------------------
  const cmp = await h.evalG((G) => {
    const out = {};
    const F = G.fx;
    const P = G.particles;
    const p = G.player.pos;
    const pos = { x: p.x + 4, y: p.y + 0.5, z: p.z + 4 };
    P.clear();
    F.clear();
    const e0 = P.emitted;
    F.explosion(pos, 1.5);
    out.bursts = P.emitted - e0;
    out.expl = P.count;
    out.trauma = F.trauma;
    G.debug.advance(0.05, { render: true });
    out.shakeLen = F.shakeOffset.length();
    out.lightsBusy = F.stats().lightsBusy;
    for (const k of ['flesh', 'body', 'metal', 'concrete', 'wood', 'glass', 'water', 'dirt', 'sand', 'grass', 'snow', 'vehicle', '???']) F.impact(k, pos, { x: 0, y: 1, z: 0 });
    F.splash(pos, 1);
    F.dustPuff(pos, 1);
    F.bloodHit(pos, { x: 1, y: 0, z: 0 }, 1);
    F.glassShatter(pos, 1, { x: 1, y: 0, z: 0 });
    F.muzzleFlash(pos, { x: 1, y: 0, z: 0 }, 1);
    F.tracer(pos, { x: pos.x + 40, y: pos.y, z: pos.z });
    for (let i = 0; i < 12; i++) F.lightFlash(pos, 0xffaa00, 400, 0.3);
    const st = F.stats();
    out.lights = st.lights;
    out.lightsBusy2 = st.lightsBusy;
    // attachments following an entity-like target
    const target = { pos: new G.renderer.THREE.Vector3(pos.x, pos.y, pos.z), alive: true };
    const fire = F.attachFire(target, { size: 1.2 });
    const smoke = F.attachSmoke(target, { size: 1 });
    const sparks = F.attachSparks(target, { size: 1 });
    out.attach = F.stats().attachments;
    const tr = F.trail({ entity: target, style: 'rocket' });
    for (let i = 0; i < 40; i++) {
      target.pos.x += 0.3;
      G.debug.advance(1 / 30, { render: false });
    }
    out.ribbonQuads = F.stats().ribbonQuads;
    out.fireLive = P.count;
    target.alive = false;
    G.debug.advance(0.1, { render: false });
    out.attach2 = F.stats().attachments;
    fire.stop();
    smoke.stop();
    sparks.stop();
    tr.stop();
    // shake decays
    G.debug.advance(4, { render: false });
    out.traumaLater = F.trauma;
    out.lightsBusyLater = F.stats().lightsBusy;
    // slow motion: instant dip, smooth recovery
    const s0 = G.time.scale;
    F.slowmo(0.3, 0.4, { ramp: 0.3 });
    out.slow = G.time.scale;
    out.slowActive = F.slowmoActive;
    G.debug.advance(0.5, { render: false });
    out.slowMid = G.time.scale;
    G.debug.advance(1.5, { render: false });
    out.slowEnd = G.time.scale;
    out.slowBase = s0;
    F.clear();
    P.clear();
    return out;
  });
  h.assert(cmp.bursts >= 3 && cmp.expl >= 40, 'explosion emitted only ' + cmp.bursts + ' bursts / ' + cmp.expl + ' particles');
  h.assert(cmp.trauma > 0.2 && cmp.shakeLen > 0, 'explosion did not shake the camera (trauma ' + cmp.trauma + ')');
  h.assert(cmp.lightsBusy >= 1, 'explosion did not lease a pooled light');
  h.assert(cmp.lights <= 4 && cmp.lightsBusy2 <= cmp.lights, 'light pool exceeded: ' + cmp.lights);
  h.assert(cmp.attach === 3 && cmp.fireLive > 30, 'attachments did not run: ' + JSON.stringify(cmp));
  h.assert(cmp.ribbonQuads > 5, 'trail ribbon did not grow: ' + cmp.ribbonQuads);

  // fireball colour: a short white-hot flash at the ramp start, a hot orange core right after
  // (red clearly above green, green above blue) and a dark smoke tail (albedo stays near black)
  const fb = await h.evalG((G) => {
    const P = G.particles;
    const r = (t, k) => (P.rampAt('explosion', t, k) || []).map((v) => Math.round(v * 1000) / 1000);
    return { start: r(0), core: r(0.15), late: r(0.45), smoke: r(0.6, 'albedo'), tail: r(0.95, 'albedo') };
  });
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  h.assert(fb.start.length === 4, 'particles.rampAt(explosion) missing: ' + JSON.stringify(fb));
  h.assert(fb.start[0] > 3 && fb.start[1] / fb.start[0] > 0.8 && fb.start[2] / fb.start[0] > 0.65, 'fireball does not start white-hot: ' + JSON.stringify(fb.start));
  h.assert(fb.core[0] > 2 && fb.core[1] / fb.core[0] < 0.55 && fb.core[2] / fb.core[0] < 0.2, 'fireball core is not hot orange: ' + JSON.stringify(fb.core));
  h.assert(lum(fb.late) < lum(fb.core) * 0.6, 'fireball does not cool down: ' + JSON.stringify(fb));
  h.assert(lum(fb.smoke) < 0.02 && lum(fb.tail) < 0.03, 'smoke tail is not dark: ' + JSON.stringify([fb.smoke, fb.tail]));
  h.log('fireball ramp: start ' + JSON.stringify(fb.start) + ' core ' + JSON.stringify(fb.core) + ' smoke ' + JSON.stringify(fb.smoke));
  h.assert(cmp.attach2 === 0, 'attachments survive a dead target: ' + cmp.attach2);
  h.assert(cmp.traumaLater < 0.02 && cmp.lightsBusyLater === 0, 'shake / lights did not decay: ' + JSON.stringify(cmp));
  h.assert(Math.abs(cmp.slow - 0.3 * cmp.slowBase) < 0.02 && cmp.slowActive, 'slowmo did not apply: ' + cmp.slow);
  h.assert(cmp.slowMid > cmp.slow && Math.abs(cmp.slowEnd - cmp.slowBase) < 1e-3, 'slowmo did not ramp back: ' + [cmp.slowMid, cmp.slowEnd]);

  // restore the quality-driven pools
  await h.evalG((G) => {
    G.particles.configure({ reset: true });
    G.debug.camRelease();
  });
  const errs = await h.errors();
  h.assert(errs.length === 0, 'fx errors: ' + JSON.stringify(errs).slice(0, 400));
  h.log('fx: ' + api.live + ' live from all presets, burst ' + burst.live + ' live (+' + (burst.dc1 - burst.dc0) + ' draws, ' + burst.msPerFrame.toFixed(2) +
    ' ms/frame), decals ' + dec.count + '/' + dec.cap + ', skid quads ' + dec.skidQuads + '/' + dec.budget);
};
