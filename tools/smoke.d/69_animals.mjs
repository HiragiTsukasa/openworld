// Animals, ambient scenes and social depth (G.animals, G.npcs.scenes / reputation / followers;
// src/entities/animals.js, animal_*.js, npc_scenes.js, npc_social.js): animals spawn by biome and
// stay bounded, flocks scatter and quadrupeds flee on gunfire, pet / feed / ride, damage → ragdoll
// → death, a shark attacks a swimmer offshore, ambient scenes spawn / interact / disperse / clean
// up, bus-stop waiting, reputation changes with crimes, follower orders, clear() leaves nothing.
//
// Positions come from queries (POIs, districts, biomes), never hard-coded.

export const timeout = 600;

export default async (page, h) => {
  // ---- setup: a farm at noon ----------------------------------------------------------------------
  const setup = await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    G.npcs.scenes.clear();
    G.animals.clear();
    if (G.traffic && G.traffic.clear) G.traffic.clear();
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    p.setInvincible(true);
    G.police.clear();
    G.debug.seedRandom(69);
    G.debug.setTime(12);
    G.debug.setWeather('clear');
    G.npcs.ambient = false;
    const farm = G.world.pois.find((q) => q.type === 'farm');
    G.debug.teleport(farm.x, farm.z);
    p.teleport(farm.x, NaN, farm.z, 0);
    G.debug.settle(20000);
    G.debug.advance(0.3, { render: false });
    const A = G.animals;
    const need = ['spawn', 'despawn', 'clear', 'setDensity', 'addFlock', 'scatter', 'leash', 'spawnShark', 'nearest', 'pet', 'feed', 'ride', 'dismount', 'stats'];
    return { farm: [Math.round(farm.x), Math.round(farm.z)], biome: G.world.biomeAt(farm.x, farm.z), missing: need.filter((k) => typeof A[k] !== 'function'), kinds: A.kinds.length };
  });
  h.log('setup: ' + JSON.stringify(setup));
  h.assert(setup.missing.length === 0, 'animals API complete (' + setup.missing + ')');
  h.assert(setup.kinds >= 15, 'many animal kinds (' + setup.kinds + ')');

  // ---- ambient spawn by biome, bounded, grounded, cheap -------------------------------------------
  const pop = await h.evalG((G) => {
    const P = G.player;
    G.animals.ambient = true;
    const counts = [];
    let maxD = 0;
    let floating = 0;
    let samples = 0;
    let maxQuads = 0;
    for (let i = 0; i < 8; i++) {
      G.debug.advance(3, { render: false });
      const st = G.animals.stats();
      counts.push(st.quads);
      maxQuads = Math.max(maxQuads, st.quads);
      for (const a of G.animals.list) {
        if (a.kind === 'shark') continue;
        samples++;
        maxD = Math.max(maxD, Math.hypot(a.pos.x - P.pos.x, a.pos.z - P.pos.z));
        const dy = a.pos.y - G.world.groundAt(a.pos.x, a.pos.z);
        if (!a.rag && !a.perch && (dy > 1.2 || dy < -1.0)) floating++;
      }
    }
    const st = G.animals.stats();
    const farmKinds = ['cow', 'horse', 'sheep', 'chicken', 'dog', 'cat', 'fox', 'rabbit', 'tanuki', 'boar', 'deer'];
    const odd = Object.keys(st.byKind).filter((k) => !farmKinds.includes(k));
    G.animals.ambient = false;
    return { counts, maxQuads, maxD: Math.round(maxD), floating, samples, byKind: st.byKind, odd, flocks: st.flocks, birds: st.birds, butterflies: st.butterflies, ms: st.ms };
  });
  h.log('population: ' + JSON.stringify(pop));
  h.assert(pop.maxQuads >= 4 && pop.maxQuads <= 16, 'farm animals spawn within the quadruped budget (' + pop.maxQuads + ')');
  h.assert(pop.odd.length === 0, 'only farmland kinds on a farm (' + pop.odd + ')');
  h.assert(pop.maxD < 160, 'animals stay within the despawn ring (' + pop.maxD + ' m)');
  h.assert(pop.floating === 0, 'animals stand on the ground (' + pop.floating + '/' + pop.samples + ' floating)');
  h.assert(pop.flocks >= 1 && pop.birds >= 4, 'bird flocks around a farm (' + pop.flocks + ' flocks, ' + pop.birds + ' birds)');
  h.assert(pop.butterflies > 0, 'butterflies by day in the fields');

  // ---- every kind spawns; movement; flee on gunfire; flock scatter ---------------------------------
  const flee = await h.evalG((G) => {
    const P = G.player;
    G.animals.clear();
    const kinds = ['dog', 'cat', 'deer', 'boar', 'fox', 'rabbit', 'monkey', 'cow', 'horse', 'chicken', 'sheep', 'tanuki'];
    const bad = [];
    const list = [];
    kinds.forEach((k, i) => {
      const a = G.animals.spawn(k, { pos: { x: P.pos.x + 6 + (i % 4) * 2.5, y: NaN, z: P.pos.z + 6 + Math.floor(i / 4) * 2.5 } });
      if (!a || a.type !== 'animal' || a.faction !== 'animal' || !(a.health > 0) || !(a.radius > 0)) bad.push(k);
      else list.push(a);
    });
    const fl = G.animals.addFlock('pigeon', P.pos.x + 10, P.pos.z - 6, 10);
    G.debug.advance(4, { render: false });
    const p0 = list.map((a) => [a.pos.x, a.pos.z]);
    G.debug.advance(8, { render: false });
    let moved = 0;
    list.forEach((a, i) => {
      if (Math.hypot(a.pos.x - p0[i][0], a.pos.z - p0[i][1]) > 0.4) moved++;
    });
    const flockBefore = fl.state;
    G.events.emit('stimulus', { kind: 'gunfire', pos: P.pos, radius: 60, intensity: 1, source: P });
    G.debug.advance(0.8, { render: false });
    let fleeing = 0;
    for (const a of list) if (a.state === 'flee' || a.state === 'charge') fleeing++;
    const flockAfter = fl.state;
    G.debug.advance(3, { render: false });
    let away = 0;
    list.forEach((a, i) => {
      const d0 = Math.hypot(p0[i][0] - P.pos.x, p0[i][1] - P.pos.z);
      const d1 = Math.hypot(a.pos.x - P.pos.x, a.pos.z - P.pos.z);
      if (d1 > d0 + 1) away++;
    });
    return { bad, n: list.length, moved, fleeing, away, flockBefore, flockAfter };
  });
  h.log('flee: ' + JSON.stringify(flee));
  h.assert(flee.bad.length === 0, 'every quadruped kind spawns as an animal entity (' + flee.bad + ')');
  h.assert(flee.moved >= 4, 'animals move about on their own (' + flee.moved + '/' + flee.n + ')');
  h.assert(flee.fleeing >= flee.n * 0.6, 'most animals flee gunfire (' + flee.fleeing + '/' + flee.n + ')');
  h.assert(flee.away >= 4, 'fleeing animals get farther from the shooter (' + flee.away + ')');
  h.assert(flee.flockBefore === 'ground' && flee.flockAfter === 'flying', 'pigeons take off at gunfire (' + flee.flockBefore + ' → ' + flee.flockAfter + ')');

  // ---- pet / feed / ride / cow tipping ------------------------------------------------------------
  // Deterministic: seeded, a calm tame dog right next to the player, the pet checked with a
  // bounded loop on the event + pose, the horse turned towards open ground before the ride.
  const pet = await h.evalG((G) => {
    const P = G.player;
    G.animals.clear();
    G.input.simulate(null);
    if (P.state !== 'foot') P.setState('foot');
    G.debug.seedRandom(6901);
    const dog = G.animals.spawn('dog', { pos: { x: P.pos.x + 1.5, y: NaN, z: P.pos.z + 1.5 }, calm: true, tame: true, state: 'idle', stateDur: 10 });
    const cow = G.animals.spawn('cow', { pos: { x: P.pos.x - 2, y: NaN, z: P.pos.z + 2 } });
    G.debug.advance(0.5, { render: false });
    const items = dog.getInteractions(P).map((i) => i.label);
    let petEv = 0;
    const onPet = () => petEv++;
    G.events.on('animal:pet', onPet);
    G.animals.pet(dog);
    const isHappy = () => dog.rig.happy > 0 || dog.state === 'sit' || dog.state === 'lie' || dog.state === 'happy';
    let happy = false;
    let waited = 0;
    for (let i = 0; i < 30; i++) {
      happy = isHappy();
      if (petEv > 0 && happy) break;
      G.debug.advance(1 / 30, { render: false });
      waited++;
    }
    G.events.off('animal:pet', onPet);
    const dogState = dog.state;
    const cowItems = cow.getInteractions(P).map((i) => i.label);
    const tip = cowItems.find((l) => /倒す/.test(l));
    const tipAct = cow.getInteractions(P).find((i) => /倒す/.test(i.label));
    if (tipAct) tipAct.action(P);
    G.debug.advance(1.5, { render: false });
    const tipped = cow.state === 'tipped' || !!cow.rag || cow.rig.pose === 'dead' || cow.state === 'lie';
    const cowState = cow.state;
    // ride the horse: alone, facing open ground (fences / the farm house would stop it)
    G.animals.despawn(dog);
    G.animals.despawn(cow);
    const GR = G.physics.GROUPS;
    const hx = P.pos.x + 3;
    const hz = P.pos.z - 2;
    let bestYaw = 0;
    let bestFree = -1;
    for (let k = 0; k < 16; k++) {
      const yaw = (k * Math.PI) / 8;
      let free = 0;
      for (let d = 2; d <= 14; d += 1.5) {
        const x = hx + Math.sin(yaw) * d;
        const z = hz + Math.cos(yaw) * d;
        let hit = false;
        G.physics.overlapSphere({ x, y: G.world.groundAt(x, z) + 1.1, z }, 0.9, () => {
          hit = true;
        }, { groups: GR.STATIC | GR.PROP | GR.VEHICLE });
        if (hit || G.world.isWater(x, z)) break;
        free = d;
      }
      if (free > bestFree) {
        bestFree = free;
        bestYaw = yaw;
      }
    }
    const horse = G.animals.spawn('horse', { pos: { x: hx, y: NaN, z: hz }, yaw: bestYaw, calm: true, state: 'idle', stateDur: 10 });
    horse.yaw = bestYaw;
    G.debug.advance(0.3, { render: false });
    const rideItem = horse.getInteractions(P).find((i) => /乗る/.test(i.label));
    P.teleport(horse.pos.x + Math.cos(bestYaw), NaN, horse.pos.z - Math.sin(bestYaw), bestYaw);
    horse.yaw = bestYaw;
    G.animals.ride(horse);
    G.debug.advance(0.5, { render: false });
    const riding = P.state === 'animalRide' && G.animals.riding === horse;
    const p0 = [P.pos.x, P.pos.z];
    G.input.simulate({ move: { x: 0, y: 1 } });
    G.debug.advance(3, { render: false });
    G.input.simulate(null);
    const rode = Math.hypot(P.pos.x - p0[0], P.pos.z - p0[1]);
    G.animals.dismount();
    G.debug.advance(0.5, { render: false });
    return { items, petEv, happy, waited, dogState, cowItems, tip: !!tip, tipped, cowState, rideItem: !!rideItem, riding, rode: Math.round(rode * 10) / 10, open: bestFree, after: P.state };
  });
  h.log('pet: ' + JSON.stringify(pet));
  h.assert(pet.items.includes('なでる') && pet.items.includes('えさをあげる'), 'dog offers なでる / えさをあげる (' + pet.items + ')');
  h.assert(pet.petEv === 1 && pet.happy, 'petting makes the dog happy (event + pose: ' + JSON.stringify({ petEv: pet.petEv, happy: pet.happy, state: pet.dogState }) + ')');
  h.assert(pet.tip && pet.tipped, 'a cow can be tipped (' + pet.cowItems + ' → ' + pet.cowState + ')');
  h.assert(pet.rideItem && pet.riding && pet.rode > 3 && pet.after === 'foot', 'the horse is ride-able (' + pet.rode + ' m, ' + pet.open + ' m open) and dismounts');

  // ---- damage → ragdoll → death → corpse ------------------------------------------------------------
  const dmg = await h.evalG((G) => {
    const P = G.player;
    const a = G.animals.spawn('sheep', { pos: { x: P.pos.x + 4, y: NaN, z: P.pos.z + 4 } });
    G.debug.advance(0.3, { render: false });
    let deaths = 0;
    const onDeath = (e) => {
      if (e && e.entity === a) deaths++;
    };
    G.events.on('death', onDeath);
    const d1 = G.combat.dealDamage(a, 6, { type: 'bullet', instigator: P, dir: { x: 1, y: 0, z: 0 }, impulse: 200 });
    G.debug.advance(0.5, { render: false });
    const s1 = { hp: a.health, state: a.state };
    G.combat.dealDamage(a, 999, { type: 'bullet', instigator: P, dir: { x: 1, y: 0, z: 0 }, impulse: 500 });
    G.debug.advance(0.3, { render: false });
    const s2 = { alive: a.alive, rag: !!a.rag, state: a.state };
    G.debug.advance(7, { render: false });
    G.events.off('death', onDeath);
    return { d1, s1, s2, s3: { alive: a.alive, rag: !!a.rag, pose: a.rig.pose, inList: G.animals.list.includes(a) }, deaths, bodies: G.physics.stats().bodies };
  });
  h.log('damage: ' + JSON.stringify(dmg));
  h.assert(dmg.d1 > 0 && dmg.s1.hp < 70 && dmg.s1.state === 'flee', 'a hit sheep loses health and flees');
  h.assert(!dmg.s2.alive && dmg.s2.rag && dmg.deaths === 1, 'a killing blow ragdolls the animal and emits death once');
  h.assert(!dmg.s3.rag && dmg.s3.pose === 'dead' && dmg.s3.inList, 'the ragdoll settles into a corpse');

  // ---- shark attacks a swimmer offshore -------------------------------------------------------------
  const shark = await h.evalG((G) => {
    const P = G.player;
    G.animals.clear();
    let sx = null;
    let sz = null;
    for (let r = 200; r < 7000 && sx === null; r += 100) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = P.pos.x + Math.cos(a) * r;
        const z = P.pos.z + Math.sin(a) * r;
        if (G.world.biomeAt(x, z) === 'ocean' && G.world.heightAt(x, z) < -9) {
          sx = x;
          sz = z;
          break;
        }
      }
    }
    if (sx === null) return { noWater: true };
    G.debug.teleport(sx, sz);
    P.teleport(sx, NaN, sz, 0);
    G.debug.settle(15000);
    G.debug.advance(1, { render: false });
    const s = G.animals.spawnShark(P, { dist: 14 });
    let bites = 0;
    G.events.on('animal:sharkBite', (e) => {
      if (e && e.animal === s) bites++;
    });
    const hp0 = P.health;
    P.setInvincible(false);
    let t = 0;
    for (; t < 30 && bites === 0; t++) G.debug.advance(1, { render: false });
    P.setInvincible(true);
    const hurt = P.health < hp0;
    // shot → it leaves
    G.combat.dealDamage(s, 150, { type: 'bullet', instigator: P });
    G.debug.advance(1, { render: false });
    const leaving = s.state === 'leave' || !s.alive;
    G.debug.advance(25, { render: false });
    return { swimming: P.state === 'swim', bites, t, hurt, leaving, gone: !G.animals.list.includes(s), sharks: G.animals.sharks.length };
  });
  h.log('shark: ' + JSON.stringify(shark));
  if (!shark.noWater) {
    h.assert(shark.swimming, 'the player swims offshore');
    h.assert(shark.bites >= 1 && shark.hurt, 'the shark circles, lunges and bites within ' + shark.t + ' s');
    h.assert(shark.leaving && shark.gone, 'a wounded shark leaves and is removed');
  }

  // ---- ambient scenes: spawn, scene interactions, interference, dispersal, cleanup -----------------
  const scenes = await h.evalG((G) => {
    const P = G.player;
    G.animals.clear();
    const ds = G.world.districts || [];
    const d = ds.find((x) => /down/.test(String(x.type))) || ds[0];
    const c = d.center;
    const sw = G.roads.nearestSidewalk(c.x !== undefined ? c.x : c[0], c.z !== undefined ? c.z : c[1], 400);
    G.debug.teleport(sw.x, sw.z);
    P.teleport(sw.x, NaN, sw.z, 0);
    G.debug.settle(20000);
    G.debug.setTime(15);
    // lazily built / proximity-streamed world objects (the economy's shop sign meshes `eco_signs`, the ring of
    // a job depot marker `misjob_*` …) join G.scene on the first sim ticks after the teleport, not during
    // settle(): let them in before the baselines, so the counts below only see what the scenes leave behind
    G.debug.advance(2, { render: false });
    G.debug.settle(5000);
    const kinds = Object.keys(G.npcs.scenes.defs);
    const countEnts = () => G.entities.all.filter((e) => e.type === 'npc' || e.type === 'animal' || e.scene).length;
    const ents0 = countEnts();
    // world UI markers (layer 2, e.g. proximity rings) may stream in near the spot; they are not scene leftovers
    const countObjs = () => G.scene.children.filter((o) => o.layers.mask !== 1 << 2).length;
    const objs0 = countObjs();
    let started = 0;
    let ended = 0;
    G.events.on('npc:sceneStart', () => started++);
    G.events.on('npc:sceneEnd', () => ended++);
    // busker: crowd gathers, tipping works
    const bk = G.npcs.scenes.start('busker', { x: P.pos.x + 4, z: P.pos.z + 4, yaw: 0, forced: true });
    G.debug.advance(4, { render: false });
    const musician = bk ? bk.members.find((m) => m.sceneRole === 'musician') : null;
    const tipItem = musician ? musician.getInteractions(P).find((i) => /投げ銭/.test(i.label)) : null;
    const m0 = G.economy.money;
    if (tipItem) tipItem.action(P);
    const tipped = G.economy.money < m0;
    const bkMembers = bk ? bk.members.length : 0;
    // mugging: the player can stop it (scene item) → reputation up
    G.npcs.scenes.clear();
    G.npcs.clear();
    const did = d.id;
    const r0 = G.npcs.reputation(did);
    const mg = G.npcs.scenes.start('mugging', { x: P.pos.x + 4, z: P.pos.z + 4, yaw: 0, forced: true });
    G.debug.advance(2, { render: false });
    let stopItem = null;
    if (mg) for (const m of mg.members) stopItem = stopItem || m.getInteractions(P).find((i) => /やめろ/.test(i.label));
    if (mg && mg.members[0]) mg.members[0].traits.brave = 0; // a coward: bolts when told off
    if (stopItem) stopItem.action(P);
    G.debug.advance(3, { render: false });
    const r1 = G.npcs.reputation(did);
    const mgState = mg ? mg.state : null;
    // interference: gunfire breaks a scene up
    G.npcs.scenes.clear();
    G.npcs.clear();
    const sk = G.npcs.scenes.start('taichi', { x: P.pos.x + 6, z: P.pos.z + 6, yaw: 0, forced: true });
    G.debug.advance(3, { render: false });
    const activeBefore = sk ? sk.active : null;
    G.events.emit('stimulus', { kind: 'gunfire', pos: P.pos, radius: 40, intensity: 1, source: P });
    G.debug.advance(1.5, { render: false });
    const activeAfter = sk ? sk.active : null;
    let fleeing = 0;
    if (sk) for (const m of sk.members) if (m.state === 'flee' || m.state === 'cower' || m.act === 'flee' || m.act === 'cower') fleeing++;
    // every kind starts (forced) and cleans up
    const failed = [];
    for (const k of kinds) {
      G.npcs.scenes.clear();
      G.npcs.clear();
      const sc = G.npcs.scenes.start(k, { x: P.pos.x + 5, z: P.pos.z + 5, yaw: 0.4, forced: true });
      if (!sc || sc.members.length === 0) failed.push(k);
      else G.debug.advance(1, { render: false });
    }
    G.npcs.scenes.clear();
    G.npcs.clear();
    G.debug.advance(0.5, { render: false });
    const st = G.npcs.scenes.stats();
    return { kinds: kinds.length, started, ended, bkMembers, tipItem: !!tipItem, tipped, stopItem: !!stopItem, r0, r1, mgState, activeBefore, activeAfter, fleeing, failed, left: st.scenes, entsLeft: countEnts() - ents0, objsLeft: countObjs() - objs0, npcsLeft: G.npcs.list.length };
  });
  h.log('scenes: ' + JSON.stringify(scenes));
  h.assert(scenes.kinds >= 15, 'many scene kinds (' + scenes.kinds + ')');
  h.assert(scenes.started >= scenes.kinds && scenes.ended >= scenes.kinds, 'scene start / end events (' + scenes.started + '/' + scenes.ended + ')');
  h.assert(scenes.bkMembers >= 2 && scenes.tipItem && scenes.tipped, 'busker with listeners, tipping costs money');
  h.assert(scenes.stopItem && scenes.r1 > scenes.r0, 'stopping a mugging raises district reputation (' + scenes.r0 + ' → ' + scenes.r1 + ')');
  h.assert(scenes.activeBefore === true && scenes.activeAfter === false && scenes.fleeing >= 2, 'gunfire breaks a scene up (' + scenes.fleeing + ' fleeing)');
  h.assert(scenes.failed.length === 0, 'every scene kind starts when forced (' + scenes.failed + ')');
  h.assert(scenes.left === 0 && scenes.npcsLeft === 0 && scenes.entsLeft <= 0 && scenes.objsLeft <= 0, 'scene clear() leaves no scenes / NPCs / entities / objects (' + scenes.entsLeft + ', ' + scenes.objsLeft + ')');

  // ---- ambient scene scheduler picks fitting scenes by itself ---------------------------------------
  const auto = await h.evalG((G) => {
    G.npcs.ambient = true;
    G.debug.setTime(15);
    let n = 0;
    for (let i = 0; i < 12 && n === 0; i++) {
      G.debug.advance(5, { render: false });
      n = G.npcs.scenes.list.length;
    }
    const kinds = G.npcs.scenes.list.map((s) => s.kind);
    G.npcs.ambient = false;
    G.npcs.scenes.clear();
    G.npcs.clear();
    return { n, kinds };
  });
  h.log('auto: ' + JSON.stringify(auto));
  h.assert(auto.n >= 1, 'the scheduler starts an ambient scene downtown by day (' + auto.kinds + ')');

  // ---- bus stop waiting + reputation from crimes + follower orders ------------------------------
  const social = await h.evalG((G) => {
    const P = G.player;
    const stop = G.world.pois.filter((p) => p.type === 'bus_stop').sort((p, q) => Math.hypot(p.x - P.pos.x, p.z - P.pos.z) - Math.hypot(q.x - P.pos.x, q.z - P.pos.z))[0];
    let bus = null;
    if (stop) {
      G.debug.teleport(stop.x, stop.z);
      P.teleport(stop.x + 4, NaN, stop.z + 4, 0);
      G.debug.settle(15000);
      const ws = [];
      for (let i = 0; i < 2; i++) ws.push(G.npcs.spawn({ pos: { x: stop.x + 6 + i * 2, y: NaN, z: stop.z + 5 }, preset: 'business_m', behavior: 'busWait', poi: stop }));
      G.debug.advance(12, { render: false });
      bus = { n: G.npcs.waitingAt(stop).length, acts: ws.map((w) => w.act), dist: Math.round(Math.max(...ws.map((w) => Math.hypot(w.pos.x - stop.x, w.pos.z - stop.z))) * 10) / 10, onRoad: ws.filter((w) => G.roads.isOnRoad(w.pos.x, w.pos.z)).length };
      // leave the queue properly before despawning: npc_brain keeps despawned waiters in its
      // per-stop queue (max 4), so a repeated run would find this stop full
      for (const w of ws) if (w.alive && w.setBehavior) w.setBehavior('wander');
      G.npcs.clear();
      bus.after = G.npcs.waitingAt(stop).length;
    }
    // reputation: crimes lower it, labels change, wary NPCs
    const d = G.world.districtAt(P.pos.x, P.pos.z);
    const did = d ? d.id : null;
    // start from a neutral reputation (earlier parts of this run may have changed it; a value
    // clamped at -1 would hide the deltas this block measures)
    G.npcs.reputationAdd(did, -G.npcs.reputation(did), 'test');
    const r0 = G.npcs.reputation(did);
    let repEv = 0;
    G.events.on('npc:reputation', () => repEv++);
    G.events.emit('crime', { type: 'murder', pos: P.pos, severity: 3, victim: null, instigator: P });
    G.events.emit('crime', { type: 'gunfire', pos: P.pos, severity: 1, victim: null, instigator: P });
    const r1 = G.npcs.reputation(did);
    const label1 = G.npcs.reputationLabel(r1);
    const n = G.npcs.spawn({ pos: { x: P.pos.x + 2.5, y: NaN, z: P.pos.z }, preset: 'business_m', behavior: 'idle' });
    const price1 = G.npcs.hirePrice(n);
    G.npcs.reputationAdd(did, 1.5, 'test');
    const r2 = G.npcs.reputation(did);
    const price2 = G.npcs.hirePrice(n);
    const table = G.npcs.reputations();
    G.npcs.reputationAdd(did, -r2, 'reset');
    G.npcs.clear();
    // followers: orders
    G.economy.add(100000, 'test');
    const a = G.npcs.spawn({ pos: { x: P.pos.x + 2, y: NaN, z: P.pos.z + 1 }, preset: 'business_m', behavior: 'idle' });
    const b = G.npcs.spawn({ pos: { x: P.pos.x - 2, y: NaN, z: P.pos.z + 1 }, preset: 'business_f', behavior: 'idle' });
    const h1 = G.npcs.hire(a);
    const h2 = G.npcs.hire(b);
    const items = a.getInteractions(P).map((i) => i.label);
    const w = G.npcs.orderFollowers('wait');
    G.debug.advance(1, { render: false });
    const waiting = [a.base, b.base];
    const f = G.npcs.orderFollowers('follow');
    G.debug.advance(1, { render: false });
    const following = [a.base, b.base];
    const enemy = G.npcs.spawn({ pos: { x: P.pos.x + 5, y: NaN, z: P.pos.z + 5 }, preset: 'business_m', behavior: 'idle' });
    const hp0 = enemy.health;
    const at = G.npcs.orderFollowers('attack', enemy);
    G.debug.advance(4, { render: false });
    const attack = { acts: [a.act, b.act], target: a.target === enemy || b.target === enemy, hurt: enemy.health < hp0 || !enemy.alive };
    G.npcs.dismiss(a);
    G.npcs.dismiss(b);
    const followers = G.npcs.followers.length;
    G.npcs.clear();
    return { bus, r0, r1, label1, repEv, price1, r2, price2, table, hired: !!(h1 && h2), items, w, waiting, f, following, at, attack, followers };
  });
  h.log('social: ' + JSON.stringify(social));
  if (social.bus) {
    h.assert(social.bus.n === 2 && social.bus.acts.every((x) => x === 'busWait') && social.bus.dist < 5 && social.bus.onRoad === 0, 'NPCs wait beside the bus stop, off the road (' + social.bus.dist + ' m)');
    h.assert(social.bus.after === 0, 'waitingAt() forgets despawned NPCs');
  }
  h.assert(social.r1 < social.r0 - 0.2 && social.repEv >= 2 && (social.label1 === '警戒' || social.label1 === '恐怖'), 'crimes lower district reputation (' + social.r1 + ' ' + social.label1 + ')');
  h.assert(social.r2 > 0.5 && social.price2 < social.price1, 'good reputation discounts hiring (' + social.price1 + ' → ' + social.price2 + ')');
  h.assert(Object.keys(social.table).length === 0 || Object.values(social.table).every((v) => Math.abs(v) <= 1), 'reputation table stays in -1..1');
  h.assert(social.hired && social.items.includes('待て') && social.items.includes('解雇する'), 'follower menu has orders (' + social.items + ')');
  h.assert(social.w === 2 && social.waiting.every((x) => x === 'idle'), '待て makes followers wait');
  h.assert(social.f === 2 && social.following.every((x) => x === 'follow'), 'ついて来い makes them follow');
  h.assert(social.at === 2 && social.attack.target && social.attack.hurt, '攻撃 sends them at the target (' + JSON.stringify(social.attack) + ')');
  h.assert(social.followers === 0, 'dismissed');

  // ---- clear() leaves nothing behind ------------------------------------------------------------------
  const cleanup = await h.evalG((G) => {
    const P = G.player;
    const b0 = G.physics.stats().bodies;
    const countEnts = () => G.entities.all.filter((e) => e.type === 'npc' || e.type === 'animal').length;
    const e0 = countEnts();
    const o0 = G.scene.children.length;
    G.animals.spawn('cow', { pos: { x: P.pos.x + 3, y: NaN, z: P.pos.z } });
    G.animals.spawn('dog', { pos: { x: P.pos.x + 5, y: NaN, z: P.pos.z } });
    G.animals.addFlock('crow', P.pos.x, P.pos.z + 8, 6);
    const n = G.npcs.spawn({ pos: { x: P.pos.x - 3, y: NaN, z: P.pos.z }, preset: 'business_m', behavior: 'wander' });
    G.animals.leash(n, 'dog');
    G.debug.advance(2, { render: false });
    const mid = { animals: G.animals.list.length, bodies: G.physics.stats().bodies - b0 };
    G.animals.clear();
    G.npcs.clear();
    G.debug.advance(0.5, { render: false });
    const st = G.animals.stats();
    return { mid, animals: st.total, flocks: st.flocks, leashes: st.leashes, bodiesLeft: G.physics.stats().bodies - b0, entsLeft: countEnts() - e0, objsLeft: G.scene.children.length - o0 };
  });
  h.log('cleanup: ' + JSON.stringify(cleanup));
  h.assert(cleanup.mid.animals >= 3 && cleanup.mid.bodies >= 2, 'animals near the player have colliders');
  h.assert(cleanup.animals === 0 && cleanup.flocks === 0 && cleanup.leashes === 0 && cleanup.bodiesLeft === 0 && cleanup.entsLeft <= 0 && cleanup.objsLeft <= 0, 'clear() removes animals, flocks, leashes, bodies, entities and objects');

  await h.evalG((G) => {
    G.npcs.ambient = !(G.flags && G.flags.test);
    G.animals.ambient = !(G.flags && G.flags.test);
    G.player.setInvincible(false);
  });
};
