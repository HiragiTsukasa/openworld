// Pedestrians (G.npcs, src/entities/npc*.js): ambient population appears around the player out
// of view and stays bounded, walks on sidewalks (not roads), waits at signalled crosswalks,
// reacts visibly to every §13 stimulus kind, damage → ragdoll → get up → death → cash pickup,
// a witness phones the police, a hired follower rides along, carjacking pulls the driver out,
// despawn leaves no bodies / entities / scene objects behind, riot mode.
//
// Positions are found by query (districts, sidewalk graph), never hard-coded.

export const timeout = 600;

export default async (page, h) => {
  // ---- setup: downtown at noon, population on ---------------------------------------------------
  const setup = await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    if (G.animals) G.animals.clear();
    if (G.traffic && G.traffic.clear) G.traffic.clear();
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    p.setInvincible(true);
    G.police.clear();
    G.debug.seedRandom(68);
    G.debug.setTime(12);
    G.debug.setWeather('clear');
    const ds = G.world.districts || [];
    const d = ds.find((x) => /down/.test(String(x.type))) || ds.find((x) => x.kind === 'city') || null;
    const c = d ? d.center : null;
    const cx = c ? (c.x !== undefined ? c.x : c[0]) : 0;
    const cz = c ? (c.z !== undefined ? c.z : c[1]) : 0;
    const sw = G.roads.nearestSidewalk(cx, cz, 400);
    const x = sw ? sw.x : cx;
    const z = sw ? sw.z : cz;
    G.debug.teleport(x, z);
    p.teleport(x, NaN, z, 0);
    G.debug.settle(20000);
    G.debug.advance(0.3, { render: false });
    return { district: d ? d.type : null, x, z, cap: G.quality.get('npcCap'), keys: Object.keys(G.npcs).length };
  });
  h.log('downtown: ' + JSON.stringify(setup));
  h.assert(setup.district, 'a city district exists');

  // ---- API surface --------------------------------------------------------------------------------
  const api = await h.evalG((G) => {
    const N = G.npcs;
    const need = ['spawn', 'despawn', 'clear', 'setDensity', 'riot', 'nearest', 'query', 'hire', 'dismiss', 'stats', 'pickArchetype'];
    const missing = need.filter((k) => typeof N[k] !== 'function');
    const lines = N.lines && Object.keys(N.lines).length;
    const n = N.spawn({ pos: { x: G.player.pos.x + 3, y: NaN, z: G.player.pos.z }, preset: 'business_f', behavior: 'idle' });
    const methods = ['setBehavior', 'goTo', 'say', 'flee', 'attack', 'follow', 'takeDamage', 'ragdoll', 'enterVehicle', 'exitVehicle', 'getInteractions', 'onTap', 'kill', 'lookAt', 'cower'].filter((k) => typeof n[k] !== 'function');
    const said = n.say('greet', { force: true });
    const labels = n.getInteractions(G.player).map((i) => i.label);
    const near = N.nearest(G.player.pos, 10) === n;
    N.clear();
    return { missing, methods, lines, said, labels, near, arch: n.archetype, faction: n.faction };
  });
  h.log('api: ' + JSON.stringify(api));
  h.assert(api.missing.length === 0 && api.methods.length === 0, 'npc API complete (' + api.missing.concat(api.methods) + ')');
  h.assert(api.lines >= 80, 'line bank has many categories (' + api.lines + ')');
  h.assert(api.labels[0] === '話しかける' && api.labels.includes('雇う ¥' + '') === false && api.labels.some((l) => /^雇う/.test(l)) && api.labels.includes('押す'), 'interaction menu (' + api.labels + ')');
  h.assert(api.near, 'nearest() finds the NPC');

  // ---- population ---------------------------------------------------------------------------------
  const pop = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    const spawns = [];
    const off = G.events.on('npc:spawn', (e) => {
      const n = e.npc;
      if (n.ambient) spawns.push(Math.hypot(n.pos.x - P.pos.x, n.pos.z - P.pos.z));
    });
    N.ambient = true;
    N.setDensity(1);
    const counts = [];
    for (let i = 0; i < 8; i++) {
      G.debug.advance(1, { render: false });
      counts.push(N.stats().ambient);
    }
    // walk around: sample sidewalk walkers, they must not be on the carriageway
    let samples = 0;
    let onRoad = 0;
    let graph = 0;
    let maxTotal = 0;
    let maxRest = 0;
    let maxScene = 0;
    let mix = {};
    const bad = [];
    for (let i = 0; i < 40; i++) {
      G.debug.advance(0.5, { render: false });
      // members of a staged ambient scene (n.scene) come on top of the ambient target: counted apart
      let inScene = 0;
      for (const n of N.list) if (n.scene) inScene++;
      maxScene = Math.max(maxScene, inScene);
      maxRest = Math.max(maxRest, N.list.length - inScene);
      if (N.list.length > maxTotal) {
        maxTotal = N.list.length;
        // who they are (a failure names the group that broke the bound)
        mix = {};
        for (const n of N.list) {
          const k = n.ambient ? (n.vehicle ? 'ambient:vehicle' : 'ambient') : (n.persistent ? 'persistent:' : '') + (n.archetype || '?') + (n.vehicle ? ':vehicle' : '') + ':' + (n.name || '');
          mix[k] = (mix[k] || 0) + 1;
        }
      }
      for (const n of N.list) {
        if (!n.alive || n.vehicle || n.state === 'ragdoll' || n.nav.mode !== 'graph' || !n.nav.edge) continue;
        graph++;
        if (n.nav.edge.type !== 'sidewalk' || n.nav.cross) continue;
        samples++;
        if (G.roads.isOnRoad(n.pos.x, n.pos.z)) {
          onRoad++;
          if (bad.length < 4) bad.push([Math.round(n.pos.x), Math.round(n.pos.z), n.act]);
        }
      }
    }
    const st = N.stats();
    off();
    // staged scenes allowed at once here (docs/api/npc.md: scenes.max, 1 on `low`) × the largest cast (8)
    const sceneCap = (G.quality.level === 'low' ? 1 : N.scenes.max) * 8;
    return { counts, minSpawn: spawns.length ? Math.min(...spawns) : -1, nSpawns: spawns.length, samples, onRoad, graph, bad, maxTotal, maxRest, maxScene, sceneCap, mix, st };
  });
  h.log('population: ' + JSON.stringify(pop));
  h.assert(pop.counts[pop.counts.length - 1] >= 4, 'ambient pedestrians appear (' + pop.counts + ')');
  // The bound is per group: npcCap caps the ambient population, and one staged scene (casts of up to 8) is
  // documented to come on top of it. The old single bound `total <= npcCap + 6` failed whenever the scene
  // director happened to stage one of the big casts this spot allows at noon — the protest (6–8) or the
  // celebrity crowd (6–7) on the plaza — instead of the usual 3 road workers: 12 + 8 = 20, nothing leaked.
  h.assert(pop.maxRest <= setup.cap + 6, 'population stays bounded by npcCap (' + pop.maxRest + ' / ' + setup.cap + ', total ' + pop.maxTotal + ') ' + JSON.stringify(pop.mix));
  h.assert(pop.maxScene <= pop.sceneCap, 'staged scene casts stay within the scene limit (' + pop.maxScene + ' / ' + pop.sceneCap + ') ' + JSON.stringify(pop.mix));
  h.assert(pop.minSpawn >= 12, 'ambient NPCs spawn away from the player (min ' + pop.minSpawn + ' m)');
  h.assert(pop.samples > 50 && pop.onRoad / pop.samples < 0.04, 'sidewalk walkers stay off the road (' + pop.onRoad + ' / ' + pop.samples + ' ' + JSON.stringify(pop.bad) + ')');
  h.assert(pop.st.ms < 4, 'npc update cost is low (' + pop.st.ms + ' ms)');
  await h.shot('npc_population');

  // ---- crosswalk ----------------------------------------------------------------------------------
  const cw = await h.evalG((G) => {
    const N = G.npcs;
    const R = G.roads;
    const P = G.player;
    N.ambient = false;
    N.clear();
    const gr = R.sidewalkGraph;
    let best = null;
    let bd = Infinity;
    for (const e of gr.edges) {
      if (e.type !== 'crosswalk' || e.node === null || e.node === undefined || !e.cum || e.cum.length < 4) continue;
      if (R.crossingState(e.node, e.segment) === 'none') continue;
      const a = gr.nodes[e.a];
      const dd = Math.hypot(a.x - P.pos.x, a.z - P.pos.z);
      if (dd < bd) {
        bd = dd;
        best = e;
      }
    }
    if (!best) return { found: false };
    const e = best;
    const a = gr.nodes[e.a];
    G.debug.teleport(a.x + 6, a.z + 6);
    G.debug.advance(0.2, { render: false });
    // wait for the pedestrian light to TURN red: the signal phase at this point depends on the
    // whole session's simulated time (scenario order), and a light found already red may be in its
    // last quarter second (the walker then never waits) — so first let a red phase end, then catch
    // the start of the next one
    let k = 0;
    while (R.crossingState(e.node, e.segment) === 'wait' && k++ < 400) G.debug.advance(0.25, { render: false });
    k = 0;
    while (R.crossingState(e.node, e.segment) !== 'wait' && k++ < 400) G.debug.advance(0.25, { render: false });
    const n = N.spawn({ pos: { x: a.x, y: NaN, z: a.z }, preset: 'business_m', behavior: 'wander', traits: { lawful: 1, drunk: 0, curious: 0 } });
    n.actDur = 1e9;
    n.nav.mode = 'graph';
    n.nav.edge = e;
    n.nav.dir = 1;
    n.nav.s = 0;
    n.nav.cross = 1;
    n.nav.crossT = 0;
    n.nav.latX = 0;
    n.nav.waitS = Math.max(0, e.cum[1] - 0.55);
    const kerbS = e.cum[1];
    const proj = () => {
      // distance along the crosswalk direction from the start corner
      const pt = {};
      R.sidewalkPoint(e, 0, pt);
      let bestS = 0;
      let bdd = Infinity;
      for (let s = 0; s <= e.length; s += 0.25) {
        R.sidewalkPoint(e, s, pt);
        const dd = (pt.x - n.pos.x) ** 2 + (pt.z - n.pos.z) ** 2;
        if (dd < bdd) {
          bdd = dd;
          bestS = s;
        }
      }
      return bestS;
    };
    let waitedT = 0;
    let maxSWait = 0;
    let crossedAt = -1;
    let walkSeenAt = -1;
    let done = false;
    let t = 0;
    let onRoadWhileWait = 0;
    for (let i = 0; i < 400 && !done; i++) {
      G.debug.advance(0.25, { render: false });
      t += 0.25;
      const st = R.crossingState(e.node, e.segment);
      if (st === 'walk' && walkSeenAt < 0) walkSeenAt = t;
      if (n.nav.edge === e && n.nav.cross === 1) {
        if (st === 'wait') {
          waitedT += 0.25;
          maxSWait = Math.max(maxSWait, proj());
          if (R.isOnRoad(n.pos.x, n.pos.z) && proj() > kerbS + 0.3) onRoadWhileWait++;
        }
      }
      if (n.nav.edge === e && n.nav.cross === 2 && crossedAt < 0) crossedAt = t;
      if (n.nav.edge !== e && crossedAt >= 0) done = true;
    }
    const out = { found: true, len: e.length, kerbS, waitedT, maxSWait, walkSeenAt, crossedAt, done, onRoadWhileWait, act: n.act, edgeType: n.nav.edge && n.nav.edge.type, dist: bd };
    N.clear();
    return out;
  });
  h.log('crosswalk: ' + JSON.stringify(cw));
  h.assert(cw.found, 'a signalled crosswalk exists');
  h.assert(cw.waitedT >= 1 && cw.maxSWait < cw.kerbS + 0.3, 'pedestrian waits at the kerb while the light is red (' + cw.waitedT + ' s, s ' + cw.maxSWait + ' / kerb ' + cw.kerbS + ')');
  h.assert(cw.crossedAt >= 0 && cw.walkSeenAt >= 0 && cw.crossedAt >= cw.walkSeenAt - 0.3 && cw.done, 'pedestrian crosses on green and reaches the far side (' + [cw.walkSeenAt, cw.crossedAt, cw.done] + ')');

  // ---- every stimulus kind triggers a visible reaction --------------------------------------------
  const kinds = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.ambient = false;
    N.clear();
    const o = G.debug.findOpenGround(P.pos.x, P.pos.z, { radius: 9 }) || { x: P.pos.x, z: P.pos.z };
    G.debug.teleport(o.x - 10, o.z);
    G.debug.advance(0.2, { render: false });
    const cx = o.x;
    const cz = o.z;
    const cy = G.world.groundAt(cx, cz);
    const center = { x: cx, y: cy, z: cz };
    const KINDS = ['gunfire', 'explosion', 'aim', 'melee', 'crash', 'honk', 'siren', 'engineRev', 'speeding', 'scream', 'fire', 'corpse', 'theft', 'vandalism', 'alarm', 'dance', 'emote', 'bump', 'jumpOnCar', 'nudge', 'throw', 'flash', 'music', 'money', 'stunt', 'weatherShelter'];
    const res = {};
    const acts = {};
    for (let ki = 0; ki < KINDS.length; ki++) {
      const kind = KINDS[ki];
      N.clear();
      // reactions are probabilistic per NPC (e.g. siren: 50 %): a fixed random sequence per kind
      // keeps the outcome independent of what earlier scenarios / load consumed
      G.debug.seedRandom(6800 + ki);
      let body = null;
      if (kind === 'corpse') {
        // the killing itself makes people scream and run; the corpse is found afterwards
        body = N.spawn({ pos: { x: cx, y: NaN, z: cz }, preset: 'civilian_m', behavior: 'idle' });
        G.combat.dealDamage(body, 1000, { type: 'bullet' });
        G.debug.advance(0.5, { render: false });
      }
      const ring = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const r = kind === 'fire' || kind === 'flash' || kind === 'nudge' || kind === 'bump' ? 4 : 6;
        const x = cx + Math.sin(a) * r;
        const z = cz + Math.cos(a) * r;
        const n = N.spawn({ pos: { x, y: NaN, z }, preset: i & 1 ? 'civilian_f' : 'civilian_m', behavior: 'idle', yaw: a + Math.PI, traits: { brave: 0.5, curious: 0.7, lawful: 0.5, aggr: 0.2 } });
        ring.push(n);
      }
      G.debug.advance(0.1, { render: false });
      let src = P;
      let target = null;
      const pos = { x: cx, y: cy, z: cz };
      if (kind === 'aim' || kind === 'nudge' || kind === 'bump') target = ring[0];
      if (kind === 'melee') target = N.spawn({ pos: { x: cx, y: NaN, z: cz }, preset: 'civilian_m', behavior: 'idle' });
      if (kind === 'corpse') src = body;
      if (kind === 'scream') src = null;
      if (target && (kind === 'aim' || kind === 'nudge' || kind === 'bump')) {
        pos.x = target.pos.x;
        pos.z = target.pos.z;
      }
      G.events.emit('stimulus', { kind, pos, radius: kind === 'stunt' ? 50 : 25, intensity: 0.8, source: src, target, emote: kind === 'emote' ? 'wave' : undefined });
      G.debug.advance(0.25, { render: false });
      let k = 0;
      for (const n of ring) if (n.reacted === kind) k++;
      res[kind] = k;
      acts[kind] = ring.map((n) => n.act).join(',');
    }
    N.clear();
    return { res, acts };
  });
  const noReact = Object.keys(kinds.res).filter((k) => kinds.res[k] < 1);
  h.log('reactions: ' + JSON.stringify(kinds.res));
  h.assert(noReact.length === 0, 'every stimulus kind triggers a reaction (none for: ' + noReact.join(',') + ' ' + noReact.map((k) => k + ':' + kinds.acts[k]).join(' ') + ')');

  // ---- damage → ragdoll → get up → death → cash pickup ---------------------------------------------
  const dmg = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    P.setInvincible(true);
    const fx = Math.sin(P.yaw);
    const fz = Math.cos(P.yaw);
    const n = N.spawn({ pos: { x: P.pos.x + fx * 3, y: NaN, z: P.pos.z + fz * 3 }, archetype: 'office', behavior: 'idle' });
    G.debug.advance(0.2, { render: false });
    const out = {};
    G.combat.dealDamage(n, 30, { type: 'melee', instigator: P, source: P });
    out.fleeAfterHit = n.behavior;
    n.ragdoll({ impulse: { x: fx * 3, y: 3, z: fz * 3 }, duration: 0.8 });
    out.ragState = n.state;
    out.ragBody = !!n.rag;
    G.debug.advance(0.5, { render: false });
    out.flying = n.state === 'ragdoll';
    G.debug.advance(3.5, { render: false });
    out.afterRag = n.state;
    out.aliveAfterRag = n.alive;
    out.ragGone = !n.rag;
    const money0 = G.economy.money;
    let deaths = 0;
    const off = G.events.on('death', (e) => {
      if (e && (e.entity === n || e.target === n || e.npc === n)) deaths++;
    });
    G.combat.dealDamage(n, 1000, { type: 'bullet', instigator: P, source: P });
    out.dead = !n.alive && n.state === 'dead';
    out.deathEvent = deaths;
    G.debug.advance(2, { render: false });
    // the cash: a props pickup (or a npc fallback pickup) near the body
    let cash = null;
    if (G.props && G.props.free) for (const r of G.props.free) if (r.def && r.def.pickup && r.ent && r.ent.pos.distanceTo(n.pos) < 4) cash = r.ent.pos;
    if (!cash) {
      const pk = G.entities.query(n.pos, 4, (e) => e.type === 'pickup');
      if (pk.length) cash = pk[0].pos;
    }
    out.cash = !!cash || G.economy.money > money0; // already collected when it landed at the player's feet
    if (cash) {
      P.teleport(cash.x, NaN, cash.z, P.yaw);
      G.debug.advance(1, { render: false });
    }
    out.gained = G.economy.money - money0;
    out.corpseStays = N.list.includes(n);
    off();
    N.clear();
    return out;
  });
  h.log('damage: ' + JSON.stringify(dmg));
  h.assert(dmg.fleeAfterHit === 'flee', 'a hit civilian flees');
  h.assert(dmg.ragState === 'ragdoll' && dmg.ragBody && dmg.flying, 'ragdoll uses a dynamic body');
  h.assert(dmg.afterRag !== 'ragdoll' && dmg.aliveAfterRag && dmg.ragGone, 'ragdoll settles and the NPC gets up (' + dmg.afterRag + ')');
  h.assert(dmg.dead && dmg.corpseStays, 'lethal damage kills; the corpse persists');
  h.assert(dmg.cash && dmg.gained > 0, 'the dead NPC drops cash that the player can pick up (' + dmg.gained + ')');

  // ---- witness calls the police -------------------------------------------------------------------
  const wit = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    G.police.clear();
    const w = [];
    for (let i = 0; i < 5; i++) w.push(N.spawn({ pos: { x: P.pos.x + 8 + i, y: NaN, z: P.pos.z + 3 }, preset: 'civilian_m', behavior: 'idle', traits: { lawful: 1, brave: 0.6 } }));
    G.debug.advance(0.2, { render: false });
    let calls = 0;
    let witnessed = 0;
    const offC = G.events.on('npc:witnessCall', () => calls++);
    // failure report only: did the crime reach the NPC module (heat), and each witness (seen)?
    let crimeEvents = 0;
    const offE = G.events.on('crime', () => crimeEvents++);
    const heat0 = N.stats().heat;
    const tCrime = G.time.game;
    // each lawful witness phones with p = 0.12 + 0.55 x lawful (0.67 here): the test page runs on a
    // seeded random stream, so the five rolls are whatever the scenarios before left at this point —
    // in the full-suite order that position gave five misses on every run (identical heat / distances
    // / rolls). Fix the stream at the crime, as 78_fire does at ignition.
    G.debug.seedRandom(6802);
    G.police.reportCrime('assault', P.pos.clone(), { severity: 1, instigator: P });
    offE();
    const heat1 = N.stats().heat;
    const seen0 = w.map((n) => (n.mem && n.mem.seenCrimeT >= tCrime ? 1 : 0) + '@' + Math.round(Math.hypot(n.pos.x - P.pos.x, n.pos.z - P.pos.z)) + (n.call ? 'c' : ''));
    const rc = G.police.reportCrime;
    G.police.reportCrime = function (type, pos, o) {
      if (o && o.witness && o.witness.type === 'npc') witnessed++;
      return rc.apply(this, arguments);
    };
    let calling = 0;
    let marker = false;
    let menu = false;
    for (let i = 0; i < 60 && calls === 0; i++) {
      G.debug.advance(0.25, { render: false });
      for (const n of w) {
        if (n.act === 'call') {
          calling++;
          if (n.handKind === 'phone') marker = true;
          if (n.getInteractions(P).some((it) => it.label === '通報をやめさせる')) menu = true;
        }
      }
    }
    offC();
    G.police.reportCrime = rc;
    const out = { calls, witnessed, calling, marker, menu, level: G.police.level, stats: N.stats().calls };
    if (!(calling > 0 && marker && calls > 0 && witnessed > 0)) out.crime = { events: crimeEvents, heat: [heat0, heat1], seen: seen0 };
    if (!(calling > 0 && marker && calls > 0 && witnessed > 0)) out.diag = ((G, w) => {
      // why nobody phoned (a failure report only): caller slots, each witness's act / priority /
      // pending call, whether the police were looking away, units around the scene
      const P = G.player;
      const st = G.police.stats();
      let near = 0;
      for (const n of G.npcs.list || []) if (n.alive && n.faction === 'police' && Math.hypot(n.pos.x - P.pos.x, n.pos.z - P.pos.z) < 60) near++;
      return {
        callers: G.npcs.stats().callers,
        ws: w.map((n) => (n.alive ? n.act + '/' + n.prio + (n.call ? (n.call.started ? ' call*' : ' call+' + n.call.delay.toFixed(1) + 'w' + n.call.wait.toFixed(1)) : '') + (n.vehicle ? ' veh' : '') + ' ' + n.archetype + '/' + n.faction + '/L' + (n.traits && n.traits.lawful) + (n.hired ? ' hired' : '') : 'dead')),
        rnd: [Math.random.name, ...[0, 1, 2, 3, 4, 5].map(() => Math.random().toFixed(3))],
        ignore: !!G.police.ignorePlayer,
        noWanted: !!(G.sandbox && G.sandbox.cheats && G.sandbox.cheats.noWanted),
        crimes: st.crimes, ignored: st.ignored, stale: st.stale || 0, incidents: st.incidents, units: st.units, officers: st.officers, copsNear: near, state: st.state,
      };
    })(G, w);
    G.police.clear();
    N.clear();
    return out;
  });
  h.log('witness: ' + JSON.stringify(wit));
  h.assert(wit.calling > 0 && wit.marker, 'a witness makes a visible phone call');
  h.assert(wit.menu, 'the call can be interrupted from the interaction menu');
  h.assert(wit.calls > 0 && wit.witnessed > 0, 'the witness reports the crime to the police');

  // ---- interrupting a call -----------------------------------------------------------------------
  const stop = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    G.police.clear();
    const n = N.spawn({ pos: { x: P.pos.x + 2, y: NaN, z: P.pos.z + 1 }, preset: 'civilian_f', behavior: 'idle', traits: { lawful: 1 } });
    G.debug.advance(0.2, { render: false });
    let calls = 0;
    const off = G.events.on('npc:witnessCall', () => calls++);
    G.police.reportCrime('assault', P.pos.clone(), { severity: 1, instigator: P });
    for (let i = 0; i < 40 && n.act !== 'call'; i++) G.debug.advance(0.1, { render: false });
    const calling = n.act === 'call';
    const it = n.getInteractions(P).find((x) => x.label === '通報をやめさせる');
    if (it) it.action();
    G.debug.advance(9, { render: false });
    off();
    const out = { calling, item: !!it, calls, call: !!n.call };
    G.police.clear();
    N.clear();
    return out;
  });
  h.log('interrupt: ' + JSON.stringify(stop));
  h.assert(!stop.calling || (stop.item && stop.calls === 0 && !stop.call), 'an interrupted call never reaches the police (' + JSON.stringify(stop) + ')');

  // ---- hired follower rides in the player's car ---------------------------------------------------
  const fol = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    G.vehicles.clear();
    const spot = G.debug.findClearSpot(P.pos.x + 6, P.pos.z, { radius: 3 }) || { x: P.pos.x + 6, z: P.pos.z };
    const v = G.vehicles.spawn('sedan', { pos: { x: spot.x, y: NaN, z: spot.z }, yaw: 0 });
    const n = N.spawn({ pos: { x: P.pos.x - 2, y: NaN, z: P.pos.z }, archetype: 'gang', faction: 'gang_a', behavior: 'idle' });
    G.debug.advance(0.5, { render: false });
    const out = {};
    out.hired = N.hire(n) && n.hired && N.followers.includes(n) && n.behavior === 'follow';
    out.friendly = n.friendly === true && n.follower === true;
    const hp0 = n.health;
    out.ffDealt = G.combat && G.combat.dealDamage ? G.combat.dealDamage(n, 20, { type: 'bullet', instigator: P, source: P }) : 0;
    out.ffHp = n.health === hp0;
    P.teleport(spot.x + 2.5, NaN, spot.z, 0);
    G.debug.advance(1, { render: false });
    out.followDist0 = n.pos.distanceTo(P.pos);
    P.enterVehicle(v, 0, { instant: true });
    for (let i = 0; i < 40 && n.vehicle !== v; i++) G.debug.advance(0.25, { render: false });
    out.inCar = n.vehicle === v && n.seat > 0;
    out.seat = n.seat;
    P.exitVehicle({ instant: true });
    G.debug.advance(1.5, { render: false });
    out.outAgain = !n.vehicle && n.alive;
    N.dismiss(n);
    out.dismissed = !n.hired && !N.followers.includes(n);
    out.flagsCleared = n.friendly !== true && n.follower !== true;
    G.vehicles.clear();
    N.clear();
    return out;
  });
  h.log('follower: ' + JSON.stringify(fol));
  h.assert(fol.hired, 'hire() makes a follower');
  h.assert(fol.friendly && fol.ffDealt === 0 && fol.ffHp, 'a hired follower is friendly: the player cannot hurt them (' + fol.ffDealt + ')');
  h.assert(fol.flagsCleared, 'dismissing clears friendly / follower');
  h.assert(fol.inCar, 'the follower gets into the player\'s vehicle (' + fol.seat + ')');
  h.assert(fol.outAgain && fol.dismissed, 'the follower gets out with the player and can be dismissed');

  // ---- vehicle occupants + carjacking -----------------------------------------------------------
  const jack = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    G.vehicles.clear();
    const spot = G.debug.findClearSpot(P.pos.x + 5, P.pos.z, { radius: 3 }) || { x: P.pos.x + 5, z: P.pos.z };
    const v = G.vehicles.spawn('sedan', { pos: { x: spot.x, y: NaN, z: spot.z }, yaw: 0 });
    G.debug.advance(0.4, { render: false });
    const d = N.spawn({ inVehicle: v, seat: 0, preset: 'business_m' });
    const pas = N.spawn({ inVehicle: v, seat: 1, preset: 'civilian_f' });
    const out = {};
    out.seated = v.driver === d && d.vehicle === v && pas.vehicle === v && !d.body;
    G.debug.advance(0.3, { render: false });
    let stolen = null;
    const off = G.events.on('vehicle:stolen', (e) => (stolen = e));
    P.teleport(spot.x - 2.5, NaN, spot.z, Math.PI / 2);
    G.debug.advance(0.2, { render: false });
    P.enterVehicle(v);
    G.debug.advance(1.5, { render: false });
    out.playerDrives = v.driver === P;
    out.driverOut = d.vehicle === null && !!d.body;
    out.stolen = !!stolen && stolen.from === d;
    out.passengerOut = pas.vehicle !== v;
    out.driverState = d.state;
    G.debug.advance(4, { render: false });
    out.driverAct = d.act;
    out.driverAlive = d.alive;
    out.driverMoved = d.state !== 'ragdoll';
    off();
    P.exitVehicle({ instant: true });
    G.police.clear();
    G.vehicles.clear();
    out.afterVehClear = N.list.length;
    N.clear();
    return out;
  });
  h.log('carjack: ' + JSON.stringify(jack));
  h.assert(jack.seated, 'G.npcs.spawn({inVehicle, seat}) seats cheap occupants');
  h.assert(jack.playerDrives && jack.driverOut && jack.stolen, 'carjacking pulls the NPC driver out');
  h.assert(jack.passengerOut, 'passengers bail out of a carjacked car');
  h.assert(jack.driverAlive && jack.driverMoved && ['flee', 'fight', 'getup', 'call', 'walk', 'stand', 'look', 'injured'].includes(jack.driverAct), 'the pulled-out driver gets up and reacts (' + jack.driverAct + ')');

  // ---- diving out of the way: only from a car they see (or hear honking) --------------------------
  const dive = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    const home = P.pos.clone();
    const hold0 = G.vehicles.holdOutsidePhysics;
    G.vehicles.holdOutsidePhysics = false;
    N.clear();
    G.vehicles.clear();
    const X = -1500;
    const Y = 900;
    const Z = 1800;
    const slab = G.physics.addStatic(G.physics.RAPIER.ColliderDesc.cuboid(40, 0.5, 120).setFriction(0.9), { pos: { x: X, y: Y - 0.5, z: Z }, rot: { x: 0, y: 0, z: 0, w: 1 }, groups: 'STATIC' });
    const out = {};
    const run = (yaw, honk) => {
      P.teleport(X + 14, Y + 0.2, Z, 0);
      G.debug.advance(0.3, { render: false });
      const n = N.spawn({ pos: { x: X, y: Y + 0.1, z: Z }, behavior: 'idle', yaw, preset: 'business_m', traits: { drunk: 0 } });
      const v = G.vehicles.spawn('sedan', { pos: { x: X, y: Y + 1, z: Z - 60 }, yaw: 0 });
      G.debug.advance(0.5, { render: false });
      const d0 = N.stats().dives;
      const y0 = n.pos.y;
      let dove = false;
      for (let i = 0; i < 240 && v.pos.z < Z + 8; i++) {
        v.setControls({ throttle: v.speed < 12 ? 1 : 0.3 });
        if (honk && v.horn) v.horn(true);
        G.debug.advance(1 / 30, { render: false });
        if (n.act === 'dive') dove = true;
      }
      if (honk && v.horn) v.horn(false);
      const r = { dove: dove && N.stats().dives > d0, hp: Math.round(n.health), state: n.state, onSlab: Math.abs(y0 - Y) < 0.2, side: +Math.abs(n.pos.x - X).toFixed(2) };
      G.vehicles.despawn(v);
      N.despawn(n);
      return r;
    };
    out.facing = run(Math.PI, false);
    out.behind = run(0, false);
    out.honk = run(0, true);
    G.physics.remove(slab);
    G.vehicles.holdOutsidePhysics = hold0;
    P.teleport(home.x, home.y + 0.3, home.z, P.yaw);
    G.debug.advance(0.5, { render: false });
    N.clear();
    return out;
  });
  h.log('dive: ' + JSON.stringify(dive));
  h.assert(dive.facing.onSlab, 'an NPC spawned on a static platform stands on it, not on the terrain below');
  h.assert(dive.facing.dove && dive.facing.hp === 100, 'a pedestrian dives clear of a fast car coming at them (' + JSON.stringify(dive.facing) + ')');
  h.assert(!dive.behind.dove && dive.behind.hp < 100, 'a quiet car from behind catches them unaware (' + JSON.stringify(dive.behind) + ')');
  h.assert(dive.honk.dove, 'a honking car from behind is heard and dodged (' + JSON.stringify(dive.honk) + ')');

  // ---- despawn cleanup: no bodies, entities or scene objects left -------------------------------
  const leak = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    G.vehicles.clear();
    G.debug.advance(0.3, { render: false });
    const W = G.physics.world;
    const sceneBefore = G.scene.children.length;
    let bodies = 0;
    let bodiesLeft = 0;
    let entsLeft = 0;
    let groupsLeft = 0;
    let propsLeft = 0;
    let callers = 0;
    for (let round = 0; round < 2; round++) {
      const made = [];
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        made.push(N.spawn({ pos: { x: P.pos.x + Math.sin(a) * 7, y: NaN, z: P.pos.z + Math.cos(a) * 7 }, behavior: 'wander' }));
      }
      made[0].setUmbrella(true);
      made[1].hold('phone');
      made[2].ragdoll({ impulse: { x: 1, y: 2, z: 0 }, duration: 3 });
      G.combat.dealDamage(made[3], 1000, { type: 'bullet' });
      made[4].ragdoll({ impulse: { x: 0, y: 2, z: 1 }, duration: 3 });
      G.combat.dealDamage(made[4], 1000, { type: 'bullet' });
      N.hire(made[5]);
      made[6].setFilming(true);
      G.debug.advance(1, { render: false });
      // every rigid body the NPCs own right now (capsules + ragdolls)
      const handles = [];
      const props = [];
      for (const n of made) {
        if (n.body) handles.push(n.body.handle);
        if (n.rag) handles.push(n.rag.handle);
        if (n.umbrella) props.push(n.umbrella);
        if (n.handProp) props.push(n.handProp);
      }
      bodies += handles.length;
      N.clear();
      G.debug.advance(0.3, { render: false });
      for (const hd of handles) if (W.getRigidBody(hd)) bodiesLeft++;
      for (const n of made) {
        if (G.entities.has(n)) entsLeft++;
        if (n.character.group.parent) groupsLeft++;
      }
      for (const m of props) if (m.parent) propsLeft++;
      callers += N.stats().callers + N.stats().ragdolls;
    }
    return { bodies, bodiesLeft, entsLeft, groupsLeft, propsLeft, callers, sceneBefore, sceneAfter: G.scene.children.length, list: N.list.length, followers: N.followers.length };
  });
  h.log('cleanup: ' + JSON.stringify(leak));
  h.assert(leak.list === 0 && leak.followers === 0, 'clear() empties the list and followers');
  h.assert(leak.bodies > 20 && leak.bodiesLeft === 0, 'no physics bodies leak (' + leak.bodiesLeft + ' of ' + leak.bodies + ')');
  h.assert(leak.entsLeft === 0 && leak.groupsLeft === 0 && leak.propsLeft === 0 && leak.callers === 0, 'no entities / scene objects / counters leak');
  h.assert(leak.sceneAfter <= leak.sceneBefore, 'scene children do not grow (' + leak.sceneBefore + ' → ' + leak.sceneAfter + ')');

  // ---- riot ---------------------------------------------------------------------------------------
  const riot = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    P.setInvincible(true);
    const crowd = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      crowd.push(N.spawn({ pos: { x: P.pos.x + 6 + Math.sin(a) * 4, y: NaN, z: P.pos.z + Math.cos(a) * 4 }, behavior: 'wander' }));
    }
    G.debug.advance(0.3, { render: false });
    let hits = 0;
    const off = G.events.on('damage', (e) => {
      const i = e && e.info && (e.info.instigator || e.info.source);
      if (i && i.type === 'npc') hits++;
    });
    N.riot(true);
    const rioting = crowd.filter((n) => n.act === 'riot' || n.act === 'fight').length;
    G.debug.advance(8, { render: false });
    const fighting = crowd.filter((n) => n.alive && (n.act === 'riot' || n.act === 'fight')).length;
    N.riot(false);
    G.debug.advance(3, { render: false });
    const still = crowd.filter((n) => n.alive && n.act === 'riot').length;
    off();
    const out = { rioting, fighting, hits, still, flag: N.rioting };
    N.clear();
    return out;
  });
  h.log('riot: ' + JSON.stringify(riot));
  h.assert(riot.rioting >= 6, 'riot(true) turns the crowd violent (' + riot.rioting + ')');
  h.assert(riot.hits > 0, 'rioters hit each other (' + riot.hits + ')');
  h.assert(!riot.flag && riot.still === 0, 'riot(false) calms them down');

  // ---- police guard, kill attribution, event crowds ---------------------------------------------
  const fx = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    N.clear();
    N.ambient = false;
    const out = {};
    const at = (dx, dz) => ({ x: P.pos.x + dx, y: NaN, z: P.pos.z + dz });
    // officers driven by the police module (base scripted, react off) keep walking when hit
    const thug = N.spawn({ pos: at(-4, 3), archetype: 'gang', faction: 'gang_a', behavior: 'idle' });
    const cop = N.spawn({ pos: at(3, 3), preset: 'police', faction: 'police', behavior: 'scripted' });
    G.debug.advance(0.3, { render: false });
    cop.goTo({ x: P.pos.x + 12, y: P.pos.y, z: P.pos.z + 3 }, { run: false });
    G.debug.advance(0.2, { render: false });
    out.copAct0 = cop.act;
    cop.takeDamage(5, { type: 'bullet', instigator: thug, source: thug });
    G.debug.advance(0.3, { render: false });
    out.copAct = cop.act;
    // a free officer (not scripted) still fights back; one in a priority-6 reaction does not
    const cop2 = N.spawn({ pos: at(5, -3), preset: 'police', faction: 'police', behavior: 'idle' });
    const cop3 = N.spawn({ pos: at(6, 3), preset: 'police', faction: 'police', behavior: 'idle' });
    G.debug.advance(0.3, { render: false });
    cop3.setBehavior('cower', { duration: 6 });
    cop2.takeDamage(5, { type: 'bullet', instigator: thug, source: thug });
    cop3.takeDamage(5, { type: 'bullet', instigator: thug, source: thug });
    out.cop2Act = cop2.act;
    out.cop3Act = cop3.act;
    // a death without an instigator is attributed to the recent attacker (combat _lastHit)
    const vic = N.spawn({ pos: at(-3, -3), behavior: 'idle' });
    G.debug.advance(0.3, { render: false });
    let deathBy = null;
    const off = G.events.on('death', (e) => {
      if (e.entity === vic) deathBy = e.info && e.info.instigator;
    });
    G.combat.dealDamage(vic, 5, { type: 'melee', instigator: thug, source: thug });
    G.debug.advance(0.5, { render: false });
    vic.takeDamage(500, { type: 'fall' });
    off();
    out.deathByAttacker = deathBy === thug;
    N.clear();
    // event crowd: after the event its members vanish out of view instead of turning ambient
    const sc = N.scenes.start('celebrity', { x: P.pos.x + 8, z: P.pos.z + 8, yaw: 0, forced: true, near: true, event: true });
    out.crowd = sc ? sc.members.length : 0;
    if (sc) {
      G.debug.advance(1, { render: false });
      const mem = sc.members.slice();
      const amb0 = N.stats().ambient;
      sc.disperse('event');
      out.vanishFlag = mem.every((n) => !n.alive || n.vanish === true);
      out.ambAfter = N.stats().ambient - amb0;
      // look away (straight up): the crowd is out of view and despawns
      G.debug.cam(P.pos.x, P.pos.y + 3, P.pos.z, P.pos.x + 0.01, P.pos.y + 60, P.pos.z);
      G.debug.advance(1.2, { render: false });
      out.left = mem.filter((n) => N.list.includes(n)).length;
      G.debug.camRelease();
    }
    N.scenes.clear();
    N.clear();
    return out;
  });
  h.log('fixes: ' + JSON.stringify(fx));
  h.assert(fx.copAct0 === 'goto' && fx.copAct !== 'fight', 'a scripted officer is not hijacked by a damage reaction (' + fx.copAct0 + ' → ' + fx.copAct + ')');
  h.assert(fx.cop2Act === 'fight' && fx.cop3Act === 'cower', 'a free officer fights back; a priority-6 reaction is kept (' + fx.cop2Act + ', ' + fx.cop3Act + ')');
  h.assert(fx.deathByAttacker, 'a death without instigator falls back to target._lastHit');
  h.assert(fx.crowd >= 4 && fx.vanishFlag && fx.ambAfter === 0 && fx.left === 0, 'an event crowd despawns out of view after the event (' + JSON.stringify(fx) + ')');

  // ---- busy downtown: ambient pedestrians fill the street at q=high --------------------------------
  const busy = await h.evalG((G) => {
    const N = G.npcs;
    const P = G.player;
    const q0 = G.quality.level;
    N.clear();
    N.setDensity(1);
    G.debug.setQuality('high');
    G.debug.setTime(12);
    const s = G.debug.findDriveSpot ? G.debug.findDriveSpot(-20, 120, { length: 60 }) : null;
    const x = s ? s.x : -20;
    const z = s ? s.z : 120;
    G.debug.teleport(x, z);
    P.teleport(x, NaN, z, s ? s.yaw || 0 : 0);
    G.debug.settle(20000);
    N.ambient = true;
    G.debug.advance(6, { render: false });
    let k80 = 0;
    let inView = 0;
    const cam = G.camera;
    cam.updateMatrixWorld();
    for (const n of N.list) {
      if (!n.alive) continue;
      if (Math.hypot(n.pos.x - P.pos.x, n.pos.z - P.pos.z) < 80) k80++;
      const v = n.pos.clone();
      v.y += 1;
      v.project(cam);
      if (Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1) inView++;
    }
    const out = { k80, inView, target: N.stats().target, cap: G.quality.get('npcCap'), district: (G.world.districtAt(P.pos.x, P.pos.z) || {}).type };
    N.ambient = false;
    N.clear();
    G.debug.setQuality(q0);
    return out;
  });
  h.log('busy downtown: ' + JSON.stringify(busy));
  h.assert(busy.k80 >= 10, 'at least 10 pedestrians within 80 m downtown by day at q=high (' + busy.k80 + ')');
  h.assert(busy.inView >= 5, 'the street in view is populated after arriving (' + busy.inView + ' in view)');

  // ---- tidy up ------------------------------------------------------------------------------------
  await h.evalG((G) => {
    G.npcs.clear();
    G.npcs.ambient = false;
    G.npcs.setDensity(1);
    G.police.clear();
    G.player.setInvincible(false);
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(1);
    G.debug.seedRandom(null);
  });
};
