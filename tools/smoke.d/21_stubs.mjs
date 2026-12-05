// Gameplay / UI stub scenario: every system of ARCHITECTURE §3.4 is registered, the stub APIs
// return correctly shaped values and never throw, and the minimal behaviours work (money,
// inventory, wanted level, damage / explosions, NPCs, AI driver, fire, shops, missions, phone,
// title / pause screens, photo mode).

export const timeout = 600;

const SYSTEMS = ('renderer physics entities textures materials audio radio ui hud touch minimap phone menus markers particles decals fx ' +
  'characters vehicles player cameraRig interaction npcs animals traffic aiDrivers police combat inventory fire destruction economy ' +
  'shops stats missions activities worldEvents news sandbox gadgets photo save debug').split(' ');

export default async (page, h) => {
  // ---- registration + order ----------------------------------------------------------------------
  const sys = await h.evalG((G) => G.systems.map((s) => [s.name, s.order]));
  const names = sys.map((s) => s[0]);
  for (const n of SYSTEMS) h.assert(names.includes(n), 'system "' + n + '" is registered');
  const order = Object.fromEntries(sys);
  const TABLE = { audio: 20, radio: 21, minimap: 27, phone: 28, menus: 29, markers: 29.5, particles: 36, decals: 37, fx: 38, buildings: 50, props: 52, vegetation: 54, landmarks: 56, interiors: 58, vehicles: 62, player: 64, cameraRig: 65, interaction: 66, npcs: 68, animals: 70, traffic: 72, aiDrivers: 73, police: 74, combat: 76, inventory: 77, fire: 78, destruction: 79, economy: 80, shops: 82, stats: 83, missions: 84, activities: 86, worldEvents: 87, news: 87.5, sandbox: 88, gadgets: 89, photo: 90 };
  for (const n in TABLE) h.assert(order[n] === TABLE[n], 'system "' + n + '" has order ' + TABLE[n] + ' (got ' + order[n] + ')');

  // ---- clean start ---------------------------------------------------------------------------------
  await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    G.animals.clear();
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    const w = G.world;
    const sp = w && w.spawnPoint && Number.isFinite(w.spawnPoint.x) ? w.spawnPoint : { x: 0, z: -40, yaw: Math.PI };
    G.debug.teleport(sp.x, sp.z);
    p.teleport(sp.x, NaN, sp.z, sp.yaw || 0);
    p.setInvincible(false);
    p.heal(1000);
    G.police.clear();
    if (G.debug.seedRandom) G.debug.seedRandom(21);
    G.debug.advance(0.3, { render: false });
  });

  // ---- economy / inventory / stats -------------------------------------------------------------
  const eco = await h.evalG((G) => {
    const out = {};
    const E = G.economy;
    out.start = E.startMoney;
    E.set(5000, 'test');
    const events = [];
    const off = G.events.on('money:change', (e) => events.push([e.money, e.delta, e.reason]));
    out.add = E.add(1500, 'job');
    out.spendOk = E.spend(2000, 'shop');
    out.spendTooMuch = E.spend(999999, 'shop');
    out.afford = [E.canAfford(4500), E.canAfford(4501)];
    out.money = E.money;
    off();
    out.events = events;
    const I = G.inventory;
    I.clear();
    out.fistOnly = I.weapons.length === 1 && I.current === 'fist';
    out.give = I.give('medkit', 2);
    out.has = [I.has('medkit'), I.has('medkit', 3), I.has('nothing')];
    out.remove = I.remove('medkit', 1);
    out.hasAfter = I.has('medkit');
    I.give('pistol');
    out.weapon = I.has('pistol') && I.weapons.includes('pistol');
    out.ammo = I.ammo('pistol');
    out.addAmmo = I.addAmmo('pistol', 10) === out.ammo + 10;
    out.equip = I.equip('pistol') && I.current === 'pistol';
    out.equipMissing = I.equip('rpg');
    I.equip('fist');
    const S = G.stats;
    const before = S.get('smokeTest') || 0;
    S.inc('smokeTest', 3);
    out.stat = S.get('smokeTest') - before;
    out.unlock = typeof S.unlock === 'function';
    return out;
  });
  h.assert(eco.start === 5000, 'a new game starts with ¥5000 (' + eco.start + ')');
  h.assert(eco.add === 6500 && eco.spendOk && !eco.spendTooMuch && eco.money === 4500, 'money add / spend (' + eco.money + ')');
  h.assert(eco.afford[0] && !eco.afford[1], 'canAfford');
  h.assert(eco.events.length === 2 && eco.events[0][1] === 1500 && eco.events[1][1] === -2000, 'money:change events ' + JSON.stringify(eco.events));
  h.assert(eco.fistOnly && eco.give === 2 && eco.has[0] && !eco.has[1] && !eco.has[2] && eco.hasAfter, 'inventory item counts');
  h.assert(eco.weapon && eco.ammo > 0 && eco.addAmmo && eco.equip && !eco.equipMissing, 'inventory weapons / ammo / equip');
  h.assert(eco.stat === 3 && eco.unlock, 'stats.inc / get');

  // ---- police ------------------------------------------------------------------------------------
  const pol = await h.evalG((G) => {
    const out = {};
    const P = G.police;
    const events = [];
    const off = G.events.on('wanted:change', (e) => events.push([e.prev, e.level]));
    P.clear();
    out.zero = P.level === 0 && P.state === 'none';
    P.setLevel(3);
    out.set = P.level;
    out.state = P.state;
    P.setLevel(99);
    out.clamped = P.level;
    P.clear();
    out.cleared = P.level;
    let crimes = 0;
    const offC = G.events.on('crime', () => crimes++);
    out.afterCrime = P.reportCrime('murder', G.player.pos, { severity: 1 });
    P.reportCrime('explosion', G.player.pos);
    out.afterMore = P.level;
    out.unknown = P.reportCrime('not_a_crime', G.player.pos);
    out.crimes = crimes;
    out.isCop = [P.isCop(G.player), typeof P.bribe];
    offC();
    off();
    P.clear();
    out.events = events;
    return out;
  });
  h.expectProblem(/unknown crime/i);
  h.assert(pol.zero && pol.set === 3 && pol.state !== 'none' && pol.clamped === 6 && pol.cleared === 0, 'police level get / set / clear');
  h.assert(pol.afterCrime >= 1 && pol.afterMore >= pol.afterCrime && pol.crimes >= 2, 'reportCrime raises the wanted level (' + pol.afterCrime + ' → ' + pol.afterMore + ')');
  h.assert(pol.events.length >= 4 && pol.events[0][1] === 3, 'wanted:change events ' + JSON.stringify(pol.events));
  h.assert(pol.isCop[0] === false && pol.isCop[1] === 'function', 'police.isCop / bribe');

  // ---- combat + NPCs + fx --------------------------------------------------------------------------
  const cmb = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    // open, flat ground with no colliders nearby (found by query, not a fixed offset from spawn)
    const og = G.debug.findOpenGround ? G.debug.findOpenGround(p.pos.x, p.pos.z, { radius: 18, maxR: 900 }) : null;
    if (og) {
      G.debug.teleport(og.x, og.z);
      p.teleport(og.x, NaN, og.z, p.yaw);
      G.debug.advance(0.3, { render: false });
    }
    out.open = og ? [Math.round(og.x), Math.round(og.z)] : null;
    const yaw = p.yaw;
    const at = (d, side) => ({ x: p.pos.x + Math.sin(yaw) * d - Math.cos(yaw) * side, z: p.pos.z + Math.cos(yaw) * d + Math.sin(yaw) * side });
    const npc = G.npcs.spawn({ pos: at(6, 0), preset: 'civilian_m', behavior: 'wander' });
    out.npc = npc.type === 'npc' && !!npc.character && npc.alive && G.npcs.list.includes(npc) && G.entities.has(npc);
    const a = npc.pos.clone();
    G.debug.advance(8, { render: false });
    out.walked = npc.pos.distanceTo(a);
    const wy = G.world && G.world.groundAt ? G.world.groundAt(npc.pos.x, npc.pos.z) : NaN;
    out.grounded = Math.abs(npc.pos.y - (Number.isFinite(wy) ? wy : p.pos.y)) < 0.5;
    const events = { damage: 0, death: 0, explosion: 0, stimulus: 0 };
    const offs = [
      G.events.on('damage', () => events.damage++),
      G.events.on('death', () => events.death++),
      G.events.on('explosion', () => events.explosion++),
      G.events.on('stimulus', () => events.stimulus++),
    ];
    const hp = npc.health;
    out.dealt = G.combat.dealDamage(npc, 30, { type: 'melee', source: p, instigator: p });
    out.hpDrop = hp - npc.health;
    out.fleeing = npc.behavior;
    npc.setBehavior('follow', { target: p });
    npc.say('greet');
    npc.say('こんにちは');
    G.debug.advance(1, { render: false });
    out.following = npc.behavior === 'follow';
    for (const b of ['idle', 'goto', 'flee', 'attack', 'cower', 'nonsense']) npc.setBehavior(b, { target: p, pos: p.pos });
    npc.flee(p);
    npc.attack(p);
    npc.follow(p);
    npc.ragdoll({ impulse: { x: 2, y: 3, z: 0 }, duration: 0.5 });
    G.debug.advance(2, { render: false });
    out.gotUp = npc.state !== 'ragdoll' && npc.alive;
    out.interact = (npc.getInteractions(p)[0] || {}).label;
    G.combat.dealDamage(npc, 1000, { type: 'bullet', source: p, instigator: p });
    out.dead = !npc.alive && npc.state === 'dead';
    // explosion: pushes dynamic bodies, damages entities in the radius
    const target = G.npcs.spawn({ pos: at(14, 2), behavior: 'idle' });
    const car = G.vehicles.spawn('compact', { pos: at(15, -3), yaw });
    G.debug.advance(0.6, { render: false });
    const crate = G.physics.addBody({ type: 'dynamic', pos: { x: target.pos.x + 3.2, y: target.pos.y + 0.3, z: target.pos.z }, colliders: [G.physics.RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25)], mass: 20 });
    G.debug.advance(0.4, { render: false });
    const cratePos = Object.assign({}, crate.translation());
    const carHp = car.health;
    const fxBefore = G.particles.emitted;
    out.hits = G.combat.explode({ x: target.pos.x + 1.2, y: target.pos.y + 0.5, z: target.pos.z }, { radius: 7, damage: 200, force: 9000, instigator: p });
    G.debug.advance(1.2, { render: false });
    out.targetDead = !target.alive;
    out.carDamaged = car.health < carHp;
    const cp = crate.translation();
    out.pushed = Math.hypot(cp.x - cratePos.x, cp.y - cratePos.y, cp.z - cratePos.z);
    G.physics.remove(crate);
    out.particles = G.particles.emitted - fxBefore;
    out.events = events;
    out.wanted = G.police.level;
    // melee + fire through the combat API
    const dummy = G.npcs.spawn({ pos: at(1.2, 0), behavior: 'idle' });
    G.debug.advance(0.2, { render: false });
    const hit = G.combat.melee(p, { range: 2.2, damage: 15 });
    out.melee = Array.isArray(hit) && hit.includes(dummy);
    const origin = { x: p.pos.x, y: p.pos.y + 1.4, z: p.pos.z };
    const dir = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
    const shot = G.combat.fire(p, 'pistol', origin, dir, { spread: 0 });
    out.shot = !!shot && shot.entity === dummy;
    out.lock = G.combat.lockOnTarget(p, { range: 30 }) === dummy;
    for (const off of offs) off();
    G.npcs.clear();
    G.vehicles.clear();
    G.police.clear();
    out.left = G.npcs.list.length;
    return out;
  });
  h.assert(cmb.npc && cmb.grounded, 'G.npcs.spawn creates an NPC entity on the ground');
  h.assert(cmb.walked > 1, 'the placeholder NPC walks around (' + cmb.walked.toFixed(2) + ' m in 8 s)');
  h.assert(cmb.dealt === 30 && cmb.hpDrop === 30 && cmb.fleeing === 'flee', 'NPC takes damage and reacts (' + cmb.fleeing + ')');
  h.assert(cmb.following && cmb.gotUp && cmb.interact === '話しかける', 'NPC behaviours / ragdoll / interaction');
  h.assert(cmb.dead, 'NPC dies at 0 health');
  h.assert(cmb.hits >= 1 && cmb.targetDead && cmb.carDamaged, 'explosion damages entities in its radius (' + cmb.hits + ' hits)');
  h.assert(cmb.pushed > 0.5, 'explosion pushes dynamic bodies (' + cmb.pushed.toFixed(2) + ' m)');
  h.assert(cmb.events.damage >= 3 && cmb.events.death >= 2 && cmb.events.explosion >= 1 && cmb.events.stimulus >= 1, 'combat emits damage / death / explosion / stimulus ' + JSON.stringify(cmb.events));
  h.assert(cmb.particles >= 1 && cmb.wanted >= 1, 'explosion spawns particles and is reported as a crime');
  h.assert(cmb.melee && cmb.shot && cmb.lock, 'combat.melee / fire / lockOnTarget hit the NPC in front (' + [cmb.melee, cmb.shot, cmb.lock] + ')');
  h.assert(cmb.left === 0, 'npcs.clear');

  // ---- effects / audio / radio stubs ---------------------------------------------------------------
  const fx = await h.evalG((G) => {
    const out = { bad: [] };
    const pos = { x: G.player.pos.x, y: G.player.pos.y + 1, z: G.player.pos.z + 3 };
    const P = G.particles;
    for (const name of P.presets) if (P.emit(name, pos, { scale: 1 }) !== true) out.bad.push('preset ' + name);
    out.presets = P.presets.length;
    out.unknown = P.emit('no_such_preset', pos);
    const em = P.emitter('smoke', { pos, rate: 30 });
    out.emitter = !!em && em.pos && em.pos.isVector3 && em.dir && typeof em.stop === 'function' && em.active === true && typeof em.rate === 'number';
    G.debug.advance(0.3, { render: true });
    out.alive = P.count;
    em.stop();
    const d = G.decals.add('scorch', pos, { x: 0, y: 1, z: 0 }, 2);
    out.decal = !!d && typeof d.remove === 'function';
    G.decals.add('nope', pos, null, 1);
    G.decals.skid('w0', pos, 0.2, 1);
    G.decals.skidEnd('w0');
    G.fx.explosion(pos, 1);
    for (const k of ['body', 'metal', 'concrete', 'wood', 'glass', 'water', '???']) G.fx.impact(k, pos, { x: 0, y: 1, z: 0 });
    G.fx.shake(0.5, pos);
    G.fx.shake(0.3);
    G.fx.flash(0xffffff, 0.5);
    G.fx.lightFlash(pos, 0xffaa00, 5, 0.2);
    const tr = G.fx.trail({ entity: G.player, preset: 'smoke' });
    out.trail = !!tr && typeof tr.stop === 'function';
    tr.stop();
    const scale = G.time.scale;
    G.fx.slowmo(0.5, 0.05);
    out.slow = G.time.scale === 0.5;
    G.time.scale = scale;
    const A = G.audio;
    const hnd = A.play('explosion', { pos, volume: 0.5, pitch: 1.1 });
    out.handle = ['stop', 'setPos', 'setPitch', 'setVolume'].every((k) => typeof hnd[k] === 'function');
    hnd.setPos(pos);
    hnd.setPitch(1);
    hnd.setVolume(0.2);
    hnd.stop(0.1);
    out.unknownSound = !!A.play('no_such_sound');
    A.play('footstep_grass', { pos });
    A.play('voice_f_happy', { pos });
    const eng = A.engine('car');
    out.engine = ['update', 'setPos', 'stop'].every((k) => typeof eng[k] === 'function');
    eng.update({ rpm: 0.5, load: 1, speed: 10 });
    eng.setPos(pos);
    eng.stop();
    A.setListener(pos, { x: 0, y: 0, z: 1 });
    A.setVolumes({ master: 0.5, sfx: 1, music: 0, ambient: 0.3 });
    A.duck(0.5, 1);
    out.unlocked = typeof A.unlocked === 'boolean';
    const R = G.radio;
    out.stations = Array.isArray(R.stations) && R.stations.length >= 3 && R.stations.every((s) => s.id && s.name);
    R.setStation(1);
    out.station = R.current === R.stations[1];
    R.next();
    out.next = R.current === R.stations[2];
    R.setStation(null);
    out.off = R.current === null;
    G.debug.advance(1.2, { render: false });
    P.clear();
    G.decals.clear();
    return out;
  });
  h.expectProblem(/unknown preset|unknown kind|unknown sound/);
  h.assert(fx.bad.length === 0 && fx.presets >= 34 && fx.unknown === false, 'particles.emit accepts every preset: ' + fx.bad.join(', '));
  h.assert(fx.emitter && fx.alive > 0, 'particles.emitter handle + live particles (' + fx.alive + ')');
  h.assert(fx.decal && fx.trail && fx.slow, 'decals / fx stubs');
  h.assert(fx.handle && fx.unknownSound && fx.engine && fx.unlocked, 'audio handles are always returned');
  h.assert(fx.stations && fx.station && fx.next && fx.off, 'radio stations');

  // ---- AI driver / traffic / animals ---------------------------------------------------------------
  const ai = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    // line up with a straight, clear lane (found by query) so the goto target lies along the road
    let yaw = p.yaw;
    const ds = G.debug.findDriveSpot ? G.debug.findDriveSpot(p.pos.x, p.pos.z, { length: 90, left: 1.4, right: 1.4 }) : null;
    const nl = ds ? ds : G.roads && G.roads.nearestLane ? G.roads.nearestLane(p.pos.x, p.pos.z, 200) : null;
    const lp = nl && nl.lane && G.roads.lanePoint ? G.roads.lanePoint(nl.lane, nl.s, {}) : null;
    if (lp && Number.isFinite(lp.x) && Number.isFinite(lp.dx)) {
      yaw = Math.atan2(lp.dx, lp.dz);
      p.teleport(lp.x + Math.cos(yaw) * 5, NaN, lp.z - Math.sin(yaw) * 5, yaw);
    }
    const fwd = (d, side) => ({ x: p.pos.x + Math.sin(yaw) * d - Math.cos(yaw) * side, z: p.pos.z + Math.cos(yaw) * d + Math.sin(yaw) * side });
    const car = G.traffic.spawn('sedan', { pos: fwd(8, 5), yaw, mode: 'goto', target: fwd(60, 9) });
    out.listed = G.traffic.list.includes(car) && !!car.ai;
    out.handle = ['setMode', 'setTarget', 'detach'].every((k) => typeof car.ai[k] === 'function');
    const a = car.pos.clone();
    G.debug.advance(6, { render: false });
    out.moved = car.pos.distanceTo(a);
    const target = fwd(60, 9);
    out.closer = Math.hypot(car.pos.x - target.x, car.pos.z - target.z) < Math.hypot(a.x - target.x, a.z - target.z) - 10;
    for (const m of ['cruise', 'flee', 'pursue', 'race', 'ram', 'escort', 'park', 'bogus']) {
      car.ai.setMode(m, p);
      G.debug.advance(0.2, { render: false });
    }
    car.ai.setMode('park');
    G.debug.advance(3, { render: false });
    out.parked = Math.abs(car.speed);
    car.ai.detach();
    G.traffic.setDensity(0.5);
    out.density = G.traffic.density;
    G.traffic.clear();
    out.cleared = G.traffic.list.length === 0 && G.vehicles.list.length === 0;
    const dog = G.animals.spawn('dog', { pos: fwd(5, 0) });
    out.animal = dog.type === 'animal' && dog.alive && G.animals.list.includes(dog);
    G.debug.advance(1, { render: false });
    G.combat.dealDamage(dog, 5, { type: 'melee', source: p });
    out.animalFlees = dog.state === 'flee';
    G.combat.dealDamage(dog, 1000, { type: 'melee', source: p });
    out.animalDead = !dog.alive;
    for (const k of G.animals.kinds) G.animals.spawn(k, { pos: fwd(7, 2) });
    G.debug.advance(0.5, { render: true });
    G.animals.clear();
    G.npcs.setDensity(0.5);
    G.npcs.riot(false);
    return out;
  });
  h.expectProblem(/unknown mode/);
  h.assert(ai.listed && ai.handle, 'traffic.spawn attaches an AI driver');
  h.assert(ai.moved > 8 && ai.closer, 'AI driver drives towards its goto target (' + ai.moved.toFixed(1) + ' m)');
  h.assert(ai.parked < 1 && ai.cleared && ai.density === 0.5, "AI 'park' stops the car; traffic.clear");
  h.assert(ai.animal && ai.animalFlees && ai.animalDead, 'animals spawn, flee and die');

  // ---- fire / destruction / shops / missions / activities / world events / news ----------------
  const gp = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const yaw = p.yaw;
    const ev = { start: 0, out: 0, brk: 0, ms: 0, mc: 0, mf: 0, news: 0 };
    const offs = [
      G.events.on('fire:start', () => ev.start++),
      G.events.on('fire:out', () => ev.out++),
      G.events.on('prop:break', () => ev.brk++),
      G.events.on('mission:start', () => ev.ms++),
      G.events.on('mission:complete', () => ev.mc++),
      G.events.on('mission:fail', () => ev.mf++),
      G.events.on('news', () => ev.news++),
    ];
    const pos = { x: p.pos.x + Math.sin(yaw) * 12, y: p.pos.y, z: p.pos.z + Math.cos(yaw) * 12 };
    const f = G.fire.ignite(pos, { size: 1, duration: 2 });
    out.fire = !!f && f.type === 'fire' && f.alive && G.fire.list.includes(f) && G.fire.at(pos, 1);
    const victim = G.npcs.spawn({ pos, behavior: 'idle' });
    G.debug.advance(1.2, { render: false });
    out.burns = victim.health < victim.maxHealth;
    G.debug.advance(1.5, { render: false });
    out.burntOut = !f.alive && G.fire.list.length === 0;
    const f2 = G.fire.ignite(victim, {});
    out.entityFire = !!f2 && f2.target === victim && victim.onFire === true;
    out.put = G.fire.extinguish(victim);
    out.outFlag = victim.onFire === false;
    G.npcs.clear();
    const car = G.vehicles.spawn('kei_car', { pos });
    car.ignite();
    out.carFire = car.onFire && G.fire.list.length === 1;
    car.extinguish();
    G.debug.advance(0.1, { render: false });
    out.carOut = G.fire.list.length === 0;
    out.breakCar = G.destruction.break(car, { type: 'explosion' }) && car.wrecked;
    const prop = { type: 'prop', name: 'crate', pos: new G.renderer.THREE.Vector3(pos.x + 3, pos.y + 0.5, pos.z), radius: 0.5, alive: true, material: 'wood' };
    G.entities.add(prop);
    out.breakProp = G.destruction.break(prop, { type: 'melee', instigator: p }) && prop.alive === false && !G.entities.has(prop);
    out.breakTwice = G.destruction.break(prop, null);
    out.breakPlayer = G.destruction.break(p, null);
    G.debug.advance(0.5, { render: false });
    G.vehicles.clear();
    G.fire.clear();
    G.police.clear();
    // shops
    let bought = null;
    G.shops.register({ type: 'test_shop', name: 'テスト商店', items: [{ id: 'tea', label: 'お茶', price: 120, give: { item: 'tea', n: 1 } }, { id: 'gold', label: '金塊', price: 99999999 }], onBuy: (item) => (bought = item.id) });
    G.economy.set(1000, 'test');
    out.buy = G.shops.buy('test_shop', 'tea') && G.economy.money === 880 && G.inventory.has('tea') && bought === 'tea';
    out.buyPoor = G.shops.buy('test_shop', 'gold');
    out.open = G.shops.open('test_shop') && G.ui.panelOpen === 'list';
    G.ui.closePanel();
    out.openPoi = G.shops.open({ type: 'convenience_store', name: 'ムゲンマート 駅前店' });
    G.ui.closePanel();
    out.openUnknown = G.shops.open('no_such_shop');
    // missions
    let updates = 0;
    G.missions.register({ id: 'smoke_a', name: 'テスト任務', description: '説明', reward: 700, objective: '目標', onUpdate: () => updates++ });
    G.missions.register({ id: 'smoke_b', name: '時間切れ任務', timeLimit: 0.5 });
    out.startUnknown = G.missions.start('nope');
    out.start = G.missions.start('smoke_a') && G.missions.active && G.missions.active.id === 'smoke_a';
    out.busy = G.missions.start('smoke_b');
    G.debug.advance(0.2, { render: false });
    const money = G.economy.money;
    out.complete = G.missions.complete() && G.missions.active === null && G.missions.isCompleted('smoke_a') && G.economy.money === money + 700 && updates > 5;
    G.missions.start('smoke_b');
    G.debug.advance(1, { render: false });
    out.timedOut = G.missions.active === null && !G.missions.isCompleted('smoke_b');
    G.missions.start('smoke_b');
    out.fail = G.missions.fail('テスト') && G.missions.active === null;
    out.noActive = G.missions.complete() === false && G.missions.fail('x') === false;
    // activities / world events / news
    let stopped = null;
    G.activities.register({ id: 'smoke_act', name: 'テスト活動', onStop: (a, r) => (stopped = r) });
    out.activity = G.activities.start('smoke_act') && G.activities.active.id === 'smoke_act';
    G.debug.advance(0.1, { render: false });
    out.activityStop = G.activities.stop({ score: 3 }) && stopped && stopped.score === 3 && G.activities.active === null;
    let weStopped = 0;
    G.worldEvents.register({ id: 'smoke_we', name: 'テスト事件', duration: 0.3, stop: () => weStopped++ });
    const we = G.worldEvents.trigger('smoke_we', {});
    out.worldEvent = !!we && G.worldEvents.active.includes(we) && G.worldEvents.trigger('nope') === null;
    G.debug.advance(0.5, { render: false });
    out.worldEventEnded = weStopped === 1 && G.worldEvents.active.length === 0;
    const n = G.news.post('スモークテスト通信', 'gossip');
    out.news = !!n && G.news.feed[0] === n && n.category === 'gossip';
    for (const off of offs) off();
    out.ev = ev;
    return out;
  });
  h.assert(gp.fire && gp.burns && gp.burntOut, 'fire.ignite burns, hurts and goes out (' + [gp.fire, gp.burns, gp.burntOut] + ')');
  h.assert(gp.entityFire && gp.put === 1 && gp.outFlag && gp.carFire && gp.carOut, 'fires follow entities and can be extinguished (' + [gp.entityFire, gp.put, gp.outFlag, gp.carFire, gp.carOut] + ')');
  h.assert(gp.breakCar && gp.breakProp && !gp.breakTwice && !gp.breakPlayer, 'destruction.break');
  h.assert(gp.buy && !gp.buyPoor && gp.open && gp.openPoi && !gp.openUnknown, 'shops register / buy / open (' + [gp.buy, gp.buyPoor, gp.open, gp.openPoi, gp.openUnknown] + ')');
  h.assert(!gp.startUnknown && gp.start && !gp.busy && gp.complete, 'missions start / complete with reward (' + [gp.startUnknown, gp.start, gp.busy, gp.complete] + ')');
  h.assert(gp.timedOut && gp.fail && gp.noActive, 'missions fail / time limit');
  h.assert(gp.activity && gp.activityStop && gp.worldEvent && gp.worldEventEnded && gp.news, 'activities / worldEvents / news');
  h.assert(gp.ev.start >= 3 && gp.ev.out >= 3 && gp.ev.brk >= 1 && gp.ev.ms === 3 && gp.ev.mc === 1 && gp.ev.mf === 2 && gp.ev.news >= 1, 'gameplay events ' + JSON.stringify(gp.ev));

  // ---- sandbox / gadgets -------------------------------------------------------------------------------
  const sb = await h.evalG((G) => {
    const out = {};
    const S = G.sandbox;
    const p = G.player;
    const v = S.spawn('vehicle', 'scooter');
    out.vehicle = !!v && v.type === 'vehicle' && v.def.id === 'scooter' && v.pos.distanceTo(p.pos) < 12;
    const n = S.spawn('npc', 'tourist');
    out.npc = !!n && n.type === 'npc' && n.preset === 'tourist';
    const a = S.spawn('animal', 'cat');
    out.animal = !!a && a.type === 'animal';
    S.spawn('weapon', 'bat');
    out.weapon = G.inventory.has('bat');
    const m = G.economy.money;
    S.spawn('money', 2500);
    out.money = G.economy.money - m;
    out.unknownKind = S.spawn('unicorn', 'x');
    S.clear();
    out.cleared = G.vehicles.list.length === 0 && G.npcs.list.length === 0 && G.animals.list.length === 0;
    out.cheatUnknown = S.setCheat('nope', true);
    out.cheats = S.cheatNames.every((c) => S.setCheat(c, true) && S.cheats[c] === true);
    out.invincible = p.invincible && p.abilities.superJump && G.combat.dealDamage(p, 50, { type: 'bullet' }) === 0;
    G.police.reportCrime('murder', p.pos);
    out.noWanted = G.police.level;
    for (const c of S.cheatNames) S.setCheat(c, false);
    out.restored = !p.invincible && !p.abilities.superJump && G.time.scale === 1 && G.physics.gravityScale === 1;
    const Gd = G.gadgets;
    out.gadgets = Gd.list.length >= 5 && Gd.equip('jetpack') && Gd.current === 'jetpack' && !Gd.equip('teleporter');
    out.use = Gd.use() && Gd.active === true;
    Gd.unequip();
    out.unequipped = Gd.current === null && Gd.use() === false;
    G.police.clear();
    return out;
  });
  h.assert(sb.vehicle && sb.npc && sb.animal && sb.weapon && sb.money === 2500 && sb.unknownKind === null && sb.cleared, 'sandbox.spawn (' + JSON.stringify(sb) + ')');
  h.assert(!sb.cheatUnknown && sb.cheats && sb.invincible && sb.noWanted === 0 && sb.restored, 'sandbox cheats apply and restore');
  h.assert(sb.gadgets && sb.use && sb.unequipped, 'gadgets equip / use / unequip');

  // ---- G.ui surface never throws + minimap / markers / phone / menus / photo --------------------
  const uiRes = await h.evalG(async (G) => {
    const out = {};
    const U = G.ui;
    const p = G.player;
    U.notify('通知テスト', { type: 'good' });
    U.notify('お金', { type: 'money', icon: 'yen', duration: 1 });
    U.banner('エリア名', 'サブタイトル', { style: 'area', duration: 1 });
    for (const style of ['mission', 'pass', 'fail', 'down', 'busted']) U.banner('バナー', '', { style, duration: 0.5 });
    U.objective('目標テキスト');
    U.objective(null);
    U.prompt('調べる', { icon: 'interact' });
    U.prompt(null);
    U.speechBubble(p, 'こんにちは', 1);
    U.floatText(p.pos, '+¥100', { color: '#86f7a4' });
    U.setHudMode('vehicle');
    U.setHudMode('foot');
    U.hud.setVisible(false);
    U.hud.setVisible(true);
    await U.fade(true, 0);
    await U.fade(false, 0);
    const b = U.minimap.addBlip({ id: 'smoke_blip', pos: { x: p.pos.x + 30, y: 0, z: p.pos.z }, color: '#ff0', edge: true });
    G.minimap.addBlip({ id: 'smoke_blip2', entity: p, color: 0x00ff00 });
    U.minimap.setWaypoint(p.pos.x + 80, p.pos.z - 40);
    U.minimap.setSearchArea(p.pos.x, p.pos.z, 60);
    out.blip = b === 'smoke_blip';
    out.radar = G.minimap.draw();
    out.waypointMarker = U.marker.markers.has('waypoint');
    const mk = U.marker.add({ id: 'smoke_marker', pos: { x: p.pos.x, y: p.pos.y, z: p.pos.z + 10 }, icon: 'flag', label: 'テスト', beam: true, radius: 2 });
    G.markers.destination({ x: p.pos.x + 5, y: p.pos.y, z: p.pos.z + 5 }, { label: '目的地' });
    out.marker = mk === 'smoke_marker' && U.marker.markers.has('destination');
    G.debug.advance(0.2, { render: true });
    out.mapOpen = G.minimap.open() && U.panelOpen === 'map' && G.minimap.isOpen;
    G.debug.advance(0.6, { render: true });
    U.closePanel();
    U.minimap.setWaypoint(null);
    out.waypointCleared = !U.marker.markers.has('waypoint');
    U.minimap.setSearchArea(null);
    U.minimap.removeBlip('smoke_blip');
    G.minimap.removeBlip('smoke_blip2');
    U.marker.remove('smoke_marker');
    G.markers.destination(null);
    out.markersGone = !U.marker.markers.has('destination') && !U.marker.markers.has('smoke_marker');
    // list panel + dialog
    let picked = 0;
    const lp = U.listPanel({ title: 'リスト', items: [{ label: '項目A', sub: 'サブ', price: 100, icon: 'cart', action: () => picked++ }] });
    out.list = U.panelOpen === 'list' && typeof lp.close === 'function' && typeof lp.setItems === 'function';
    lp.setItems([{ label: '項目B' }]);
    lp.close();
    const dlg = U.dialog({ title: '確認', text: 'テストですか?', choices: [{ label: 'はい' }, { label: 'いいえ' }] });
    U.activeDialog.choose(1);
    out.dialog = (await dlg) === 1 && !U.panelOpen;
    // phone
    let rendered = 0;
    U.registerPhoneApp({ id: 'smoke_app', name: 'テスト', icon: 'star', order: 99, render: (c) => (rendered++, (c.textContent = 'ok')), badge: () => 2 });
    out.phoneApps = ['map', 'settings', 'news', 'creative', 'camera', 'smoke_app'].every((id) => U.phoneApps.some((a) => a.id === id));
    out.phoneOpen = G.phone.open() && G.phone.isOpen && U.panelOpen === 'phone' && G.input.context === 'menu';
    G.debug.advance(0.1, { render: true });
    out.phoneApp = G.phone.open('smoke_app') && G.phone.app === 'smoke_app' && rendered === 1;
    G.phone.open('news');
    G.phone.open('creative');
    G.debug.advance(0.1, { render: true });
    G.phone.close();
    out.phoneClosed = !G.phone.isOpen && G.input.context === 'foot';
    G.input.simulate({ buttons: { phone: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    out.phoneButton = G.phone.isOpen;
    G.phone.toggle();
    // settings + pause
    out.settings = G.menus.openSettings() && U.panelOpen === 'settings';
    G.debug.advance(0.1, { render: true });
    U.closePanel();
    G.input.simulate({ buttons: { pause: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    out.paused = G.time.paused && G.menus.pauseShown && G.input.context === 'menu';
    G.debug.advance(0.1, { render: true });
    G.menus.closePause();
    out.resumed = !G.time.paused && !G.menus.pauseShown && G.input.context === 'foot';
    // title
    G.menus.showTitle();
    out.title = G.menus.titleShown && G.cameraRig.mode === 'cinematic' && G.input.context === 'menu' && !G.hud.visible;
    G.debug.advance(0.3, { render: true });
    G.menus.continueGame();
    out.titleClosed = !G.menus.titleShown && G.cameraRig.mode === 'follow' && G.input.context === 'foot' && G.hud.visible;
    G.menus.showTitle();
    let newGames = 0;
    const off = G.events.on('game:new', () => newGames++);
    G.economy.set(123, 'test');
    await G.menus.startNewGame({ confirm: false });
    off();
    out.newGame = newGames === 1 && !G.menus.titleShown && G.economy.money === G.economy.startMoney && p.state === 'foot';
    // photo mode
    out.photoEnter = G.photo.enter() && G.photo.active && G.cameraRig.mode === 'photo' && G.time.paused && !G.menus.pauseShown && G.input.context === 'photo';
    G.input.simulate({ move: { x: 0, y: 1 }, look: { dx: 0.2, dy: 0.05 } });
    const cam = G.camera.position.clone();
    G.debug.advance(0.5, { render: true });
    G.input.simulate(null);
    out.photoFly = G.camera.position.distanceTo(cam) > 1;
    out.photoShot = G.photo.shoot() === 1;
    G.photo.exit();
    out.photoExit = !G.photo.active && !G.time.paused && G.cameraRig.mode === 'follow' && G.input.context === 'foot' && G.hud.visible;
    G.debug.advance(0.5, { render: true });
    return out;
  });
  h.assert(uiRes.blip && uiRes.radar && uiRes.marker && uiRes.waypointMarker && uiRes.waypointCleared && uiRes.markersGone, 'minimap blips / waypoint / markers (' + JSON.stringify(uiRes) + ')');
  h.assert(uiRes.mapOpen && uiRes.list && uiRes.dialog, 'full map, list panel and dialog');
  h.assert(uiRes.phoneApps && uiRes.phoneOpen && uiRes.phoneApp && uiRes.phoneClosed && uiRes.phoneButton, 'phone opens, lists registered apps, runs an app (' + [uiRes.phoneApps, uiRes.phoneOpen, uiRes.phoneApp, uiRes.phoneClosed, uiRes.phoneButton] + ')');
  h.assert(uiRes.settings && uiRes.paused && uiRes.resumed, 'settings panel and pause menu (' + [uiRes.settings, uiRes.paused, uiRes.resumed] + ')');
  h.assert(uiRes.title && uiRes.titleClosed && uiRes.newGame, 'title screen: continue / new game (' + [uiRes.title, uiRes.titleClosed, uiRes.newGame] + ')');
  h.assert(uiRes.photoEnter && uiRes.photoFly && uiRes.photoShot && uiRes.photoExit, 'photo mode (' + [uiRes.photoEnter, uiRes.photoFly, uiRes.photoShot, uiRes.photoExit] + ')');

  // ---- interaction: prompt + interact button + tap on a vehicle ------------------------------------
  const inter = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const yaw = p.yaw;
    const car = G.vehicles.spawn('sedan', { pos: { x: p.pos.x - Math.cos(yaw) * 2.6, z: p.pos.z + Math.sin(yaw) * 2.6 }, yaw });
    G.debug.advance(0.8, { render: true });
    G.interaction.refresh();
    out.current = G.interaction.current ? G.interaction.current.label : null;
    out.target = G.interaction.target === car;
    G.input.simulate({ buttons: { interact: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.2, { render: false });
    out.entered = p.vehicle === car && p.state === 'vehicle';
    G.input.simulate({ buttons: { enterExit: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.3, { render: false });
    out.exited = p.vehicle === null && p.state === 'foot';
    let events = 0;
    const off = G.events.on('interaction', () => events++);
    G.interaction._onTap({ entity: car, point: car.pos });
    out.tapEnter = p.vehicle === car && events === 1;
    off();
    p.exitVehicle({ instant: true });
    out.emote = p.emote('wave') === true;
    // carry / throw
    const THREE = G.renderer.THREE;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), G.materials.get('wood'));
    G.scene.add(mesh);
    const box = { type: 'prop', name: '箱', pos: mesh.position, radius: 0.35, alive: true, carryable: true, mesh };
    box.body = G.physics.addBody({ type: 'dynamic', pos: { x: p.pos.x + Math.sin(yaw) * 1.2, y: p.pos.y + 0.3, z: p.pos.z + Math.cos(yaw) * 1.2 }, colliders: [G.physics.RAPIER.ColliderDesc.cuboid(0.2, 0.2, 0.2)], mass: 5, entity: box });
    G.physics.bind(box.body, mesh);
    G.entities.add(box);
    G.vehicles.clear();
    G.debug.advance(0.5, { render: false });
    out.carry = G.interaction.carry(box) && p.carrying === box;
    G.debug.advance(0.3, { render: false });
    const before = mesh.position.clone();
    out.thrown = G.interaction.throwCarried(12) && p.carrying === null;
    G.debug.advance(0.6, { render: false });
    out.flew = mesh.position.distanceTo(before);
    G.entities.remove(box);
    G.physics.unbind(box.body);
    G.physics.remove(box.body);
    G.scene.remove(mesh);
    mesh.geometry.dispose();
    return out;
  });
  h.assert(inter.current === '乗る' && inter.target, 'the nearest vehicle offers 乗る on the interact button (' + inter.current + ')');
  h.assert(inter.entered && inter.exited, 'interact enters the vehicle, enterExit leaves it');
  h.assert(inter.tapEnter && inter.emote, 'tap on a vehicle runs its interaction; emote works');
  h.assert(inter.carry && inter.thrown && inter.flew > 2, 'carry / throw (' + inter.flew.toFixed(2) + ' m)');

  await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    G.animals.clear();
    G.fire.clear();
    G.police.clear();
    G.news.clear();
    G.inventory.clear();
    G.economy.set(G.economy.startMoney, 'test');
    G.player.heal(1000);
    if (G.debug.seedRandom) G.debug.seedRandom(null);
  });
};
