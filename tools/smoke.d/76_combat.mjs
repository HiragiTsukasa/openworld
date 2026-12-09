// Combat module scenario (ARCHITECTURE §11): weapon definitions, inventory (magazines, reserve,
// reload, items, save round-trip), hitscan damage with zones and pellets, rockets / grenades,
// taser stun, gravity gun grab + launch, paint decals, lock-on rules (nearest, friendlies, walls),
// explosion falloff, pickups, weapon wheel, NPC aim model, vehicle damage, the player-driven
// trigger through the real input, and a time-to-kill table for balancing.
//
// Stage: the airport runway (flat, open, no buildings) — `G.world.sites.runway`.

export const timeout = 420;

const WEAPON_IDS = ['fist', 'bat', 'knife', 'katana', 'pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'minigun', 'rpg', 'grenade', 'molotov', 'flamethrower', 'taser', 'gravity_gun', 'paint_gun', 'water_gun', 'fire_extinguisher'];

export default async (page, h) => {
  const t0 = Date.now();
  // ---- stage ------------------------------------------------------------------------------------
  const stage = await h.evalG((G) => {
    // independent of earlier scenarios: new-game loadout (fists + phone), no mission / wanted level
    G.debug.resetState();
    G.debug.seedRandom(76);
    const R = G.world.sites && G.world.sites.runway;
    const yaw = R ? R.yaw : 0;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const X0 = R ? R.x - fx * 280 : G.world.spawnPoint.x;
    const Z0 = R ? R.z - fz * 280 : G.world.spawnPoint.z;
    G.debug.teleport(X0, Z0);
    const p = G.player;
    if (p.state !== 'foot') p.setState('foot');
    p.teleport(X0, NaN, Z0, yaw);
    G.cameraRig.yaw = yaw;
    G.cameraRig.pitch = 0.15;
    G.input.simulate(null);
    G.debug.advance(0.3, { render: false });
    // event log (listeners are removed at the end, so repeated runs do not stack them)
    if (window.__cmbOff) window.__cmbOff();
    const offs = [];
    const on = (name, fn) => {
      G.events.on(name, fn);
      offs.push(() => G.events.off(name, fn));
    };
    window.__cmbOff = () => {
      offs.forEach((f) => f());
      window.__cmbOff = null;
    };
    const L = (window.__cmb = { fire: 0, fireIds: {}, damage: [], death: 0, explosion: [], change: [], stim: {} });
    on('weapon:fire', (e) => {
      L.fire++;
      L.fireIds[e.weapon] = (L.fireIds[e.weapon] || 0) + 1;
      L.lastFire = { weapon: e.weapon, player: e.shooter === G.player, hasOrigin: !!(e.origin && Number.isFinite(e.origin.x)), hasDir: !!(e.dir && Number.isFinite(e.dir.x)) };
    });
    on('damage', (e) => {
      if (L.damage.length < 400) L.damage.push({ id: e.target && e.target.id, type: e.target && e.target.type, amount: e.amount, kind: e.info && e.info.type, zone: e.info && e.info.zone, byPlayer: !!(e.info && e.info.instigator === G.player), weapon: e.info && e.info.weapon });
    });
    on('death', () => L.death++);
    on('explosion', (e) => L.explosion.push({ x: e.pos.x, y: e.pos.y, z: e.pos.z, radius: e.radius, damage: e.damage, byPlayer: e.instigator === G.player }));
    on('weapon:change', (e) => L.change.push(JSON.parse(JSON.stringify({ id: e.id, weapon: e.weapon }))));
    on('stimulus', (e) => (L.stim[e.kind] = (L.stim[e.kind] || 0) + 1));
    // test helpers on the page
    window.__rig = {
      X0, Z0, yaw, fx, fz,
      y: p.pos.y,
      ahead(d, side = 0, up = 0) {
        return { x: X0 + fx * d - fz * side, y: p.pos.y + up, z: Z0 + fz * d + fx * side };
      },
      origin() {
        return { x: p.pos.x, y: p.pos.y + 1.45, z: p.pos.z };
      },
      dirTo(pt, h2) {
        const o = this.origin();
        const d = { x: pt.x - o.x, y: pt.y + (h2 || 0) - o.y, z: pt.z - o.z };
        const l = Math.hypot(d.x, d.y, d.z) || 1;
        return { x: d.x / l, y: d.y / l, z: d.z / l };
      },
      npc(d, side, opts) {
        const n = G.npcs.spawn(Object.assign({ pos: this.ahead(d, side), yaw: yaw + Math.PI, preset: 'civilian_m', behavior: 'idle' }, opts || null));
        if (n && n.setBehavior) try { n.setBehavior('idle'); } catch (_) { /* optional */ }
        return n;
      },
      kill(list) {
        for (const e of list) if (e && e.alive !== false) {
          if (G.npcs && G.npcs.despawn) G.npcs.despawn(e);
          else if (typeof e.dispose === 'function') e.dispose();
        }
      },
    };
    return { X0, Z0, yaw, y: p.pos.y, surface: G.world.surfaceAt(X0, Z0), ctx: G.input.context, state: p.state, hasRunway: !!R };
  });
  h.log('stage', JSON.stringify(stage));
  h.assert(stage.state === 'foot', 'player on foot at the range (' + stage.state + ')');
  h.assert(stage.ctx === 'foot', 'input context is foot (' + stage.ctx + ')');

  // ---- definitions / wiring ------------------------------------------------------------------------
  const defs = await h.evalG((G, ids) => {
    const W = G.weapons;
    const out = { missing: [], bad: [], handlesInput: W.handlesInput, autoWheel: G.ui.autoWeaponWheel, ids: W.ids.length, icons: [] };
    for (const id of ids) {
      const d = W.get(id);
      if (!d) {
        out.missing.push(id);
        continue;
      }
      if (!(d.rate > 0) || !d.name || !d.type || !d.icon || !(d.range > 0)) out.bad.push(id);
      if (d.type !== 'melee' && d.type !== 'special' && !(d.ammo > 0)) out.bad.push(id + ':ammo');
      if (d.mag > 0 && !(d.reloadTime > 0)) out.bad.push(id + ':reload');
      if (!/^w_/.test(d.icon)) out.icons.push(id);
    }
    return out;
  }, WEAPON_IDS);
  h.assert(defs.missing.length === 0, 'every §11 weapon id is defined (missing: ' + defs.missing.join(',') + ')');
  h.assert(defs.bad.length === 0, 'weapon defs are complete (' + defs.bad.join(',') + ')');
  h.assert(defs.handlesInput === false, 'G.weapons.handlesInput === false (player drives the trigger)');
  h.assert(defs.autoWheel === false, 'G.ui.autoWeaponWheel === false (combat owns the weapon wheel)');

  // ---- inventory ---------------------------------------------------------------------------------
  const inv = await h.evalG((G) => {
    const I = G.inventory;
    const L = window.__cmb;
    const out = {};
    out.start = { weapons: I.weapons.slice(), current: I.current, phone: I.has('phone'), fistAmmo: I.ammo('fist') };
    I.give('pistol');
    out.afterGive = { has: I.has('pistol'), clip: I.clip('pistol'), reserve: I.reserve('pistol'), ammo: I.ammo('pistol'), count: I.weapons.length };
    L.change.length = 0;
    I.equip('pistol');
    out.change = L.change[0] || null;
    let used = 0;
    for (let i = 0; i < 12; i++) if (I.useAmmo('pistol', 1)) used++;
    out.afterUse = { used, clip: I.clip('pistol'), canFire: I.canFire('pistol'), emptyUse: I.useAmmo('pistol', 1), needsReload: I.needsReload('pistol') };
    out.reloadStarted = G.weapons.reload('pistol');
    out.reloadingNow = G.weapons.reloading;
    G.debug.advance(G.weapons.get('pistol').reloadTime + 0.1, { render: false });
    out.afterReload = { reloading: G.weapons.reloading, clip: I.clip('pistol'), reserve: I.reserve('pistol') };
    I.give('ammo_pistol', 5000);
    out.capped = { reserve: I.reserve('pistol'), max: G.weapons.get('pistol').maxAmmo };
    I.give('smg');
    out.cycle = [I.next(), I.next(), I.prev()];
    // items
    const p = G.player;
    p.health = Math.min(p.maxHealth || 100, 40);
    I.give('medkit', 2);
    out.medkits = I.count('medkit');
    out.used1 = I.use('medkit');
    out.healthAfter = p.health;
    out.medkitsAfter = I.count('medkit');
    out.unknownUse = I.use('no_such_item');
    I.give('onigiri', 99);
    out.onigiriCap = I.count('onigiri');
    out.removed = I.remove('onigiri', 3);
    out.onigiriLeft = I.count('onigiri');
    out.cropItems = ['coconut', 'kaki', 'rice', 'cabbage', 'corn', 'fish', 'bait', 'armor_vest', 'repair_kit', 'parachute', 'lockpick', 'collectible', 'key'].filter((k) => !I.itemDefs[k]);
    // registration of a shop item (economy)
    const reg = I.registerItem({ id: 'test_candy', name: 'テスト飴', icon: 'bowl', stack: 4, price: 100, category: 'food', use: () => true });
    I.give('test_candy', 9);
    out.registered = { ok: !!reg, count: I.count('test_candy'), used: I.use('test_candy'), left: I.count('test_candy') };
    // save round-trip
    I.equip('smg');
    const snap = JSON.parse(JSON.stringify(I.snapshot()));
    I.clear();
    out.cleared = { weapons: I.weapons.slice(), current: I.current, items: I.list().length };
    I.restore(snap);
    out.restored = { weapons: I.weapons.slice(), current: I.current, pistolAmmo: I.ammo('pistol'), smgClip: I.clip('smg'), medkits: I.count('medkit'), phone: I.has('phone') };
    return out;
  });
  h.log('inventory', JSON.stringify(inv).slice(0, 900));
  h.assert(inv.start.weapons.length === 1 && inv.start.weapons[0] === 'fist' && inv.start.current === 'fist' && inv.start.phone, 'starting loadout is fists + phone');
  h.assert(inv.start.fistAmmo === Infinity, 'fists need no ammo');
  h.assert(inv.afterGive.has && inv.afterGive.clip === 12 && inv.afterGive.reserve === 36 && inv.afterGive.ammo === 48, 'give(pistol): full magazine (12) + reserve (36)');
  h.assert(inv.change && inv.change.id === 'pistol' && inv.change.weapon && inv.change.weapon.id === 'pistol' && inv.change.weapon.name && inv.change.weapon.icon && inv.change.weapon.mag === 12 && inv.change.weapon.reserve === 36 && inv.change.weapon.ammo === 48, 'weapon:change carries {weapon:{id,name,icon,ammo,mag,reserve}}');
  h.assert(inv.afterUse.used === 12 && inv.afterUse.clip === 0 && !inv.afterUse.canFire && !inv.afterUse.emptyUse && inv.afterUse.needsReload, 'magazine empties after 12 rounds, useAmmo refuses on empty');
  h.assert(inv.reloadStarted && inv.reloadingNow, 'reload starts (reloading flag)');
  h.assert(!inv.afterReload.reloading && inv.afterReload.clip === 12 && inv.afterReload.reserve === 24, 'reload refills the magazine from the reserve (clip 12, reserve 24)');
  h.assert(inv.capped.reserve === inv.capped.max, 'reserve ammo capped at maxAmmo (' + inv.capped.reserve + ')');
  h.assert(inv.cycle[0] === 'smg' && inv.cycle[1] === 'fist' && inv.cycle[2] === 'smg', 'next/prev cycle through owned weapons (' + inv.cycle.join(',') + ')');
  h.assert(inv.medkits === 2 && inv.used1 && inv.healthAfter > 40 && inv.medkitsAfter === 1, 'medkit heals and is consumed');
  h.assert(inv.unknownUse === false, 'use(unknown) → false');
  h.assert(inv.onigiriCap === 10 && inv.removed && inv.onigiriLeft === 7, 'item stacks cap at def.stack (10) and remove(n) works');
  h.assert(inv.cropItems.length === 0, 'item defs include crops / gear / collectibles (' + inv.cropItems.join(',') + ')');
  h.assert(inv.registered.ok && inv.registered.count === 4 && inv.registered.used && inv.registered.left === 3, 'registerItem adds a usable shop item with its own stack');
  h.assert(inv.cleared.weapons.length === 1 && inv.cleared.current === 'fist', 'clear() returns to fists');
  h.assert(inv.restored.weapons.includes('pistol') && inv.restored.weapons.includes('smg') && inv.restored.current === 'smg' && inv.restored.pistolAmmo === 12 + inv.capped.max && inv.restored.smgClip === 30 && inv.restored.medkits === 1 && inv.restored.phone, 'save snapshot restores weapons, ammo, items and the equipped weapon');

  // ---- hitscan: zones, pellets, falloff, events -------------------------------------------------------
  const hs = await h.evalG((G) => {
    const rig = window.__rig;
    const L = window.__cmb;
    const C = G.combat;
    const p = G.player;
    const out = {};
    const npc = rig.npc(10, 0);
    G.debug.advance(0.2, { render: false });
    out.npc = { ok: !!npc, health: npc && npc.health, dist: npc ? Math.hypot(npc.pos.x - p.pos.x, npc.pos.z - p.pos.z) : 0 };
    if (!npc) return out;
    L.damage.length = 0;
    L.fire = 0;
    // torso
    const hit = C.fire(p, 'pistol', rig.origin(), rig.dirTo(npc.pos, 1.0), { spread: 0 });
    out.torso = { hit: !!hit, entity: !!(hit && hit.entity === npc), zone: hit && hit.zone, health: npc.health, dist: hit && hit.distance, dmg: L.damage[0] ? L.damage[0].amount : 0, byPlayer: !!(L.damage[0] && L.damage[0].byPlayer), weapon: L.damage[0] && L.damage[0].weapon };
    out.lastHit = C.lastHit === hit;
    // head
    L.damage.length = 0;
    const hh = C.fire(p, 'pistol', rig.origin(), rig.dirTo(npc.pos, 1.62), { spread: 0 });
    out.head = { hit: !!hh, zone: hh && hh.zone, dmg: L.damage[0] ? L.damage[0].amount : 0, zoneEv: L.damage[0] && L.damage[0].zone };
    out.fireEvents = L.fire;
    out.gunfireStim = L.stim.gunfire || 0;
    out.lastFire = L.lastFire;
    // shotgun pellets at 6 m
    const n2 = rig.npc(6, 1.5);
    G.debug.advance(0.1, { render: false });
    L.damage.length = 0;
    const hs2 = C.fire(p, 'shotgun', rig.origin(), rig.dirTo(n2.pos, 1.0));
    const pelletDmg = L.damage.filter((d) => d.id === n2.id);
    out.shotgun = { hits: hs2 ? hs2.hits : 0, pelletHits: pelletDmg.length, total: pelletDmg.reduce((a, d) => a + d.amount, 0), per: G.weapons.get('shotgun').damage, health: n2.health };
    // falloff: pistol at 70 m deals less than at 10 m (torso)
    const far = rig.npc(70, 8);
    G.debug.advance(0.1, { render: false });
    L.damage.length = 0;
    let farDmg = 0;
    for (let i = 0; i < 6 && !farDmg; i++) {
      C.fire(p, 'pistol', rig.origin(), rig.dirTo(far.pos, 1.0), { spread: 0 });
      farDmg = L.damage.filter((d) => d.id === far.id).reduce((a, d) => Math.max(a, d.amount), 0);
    }
    out.far = { dmg: farDmg, near: out.torso.dmg };
    // vehicle-mounted path returns the hit and draws nothing of its own
    const v = G.vehicles.spawn('sedan', { pos: rig.ahead(14, -4), yaw: rig.yaw });
    G.debug.advance(0.3, { render: false });
    const vh = v ? C.fire(p, 'rifle', rig.origin(), rig.dirTo(v.pos, 0.9), { spread: 0 }) : null;
    out.vehicle = { ok: !!v, hit: !!(vh && vh.entity === v), health: v && v.health, max: v && v.maxHealth };
    const mounted = v ? C.fire(v, 'minigun', { x: v.pos.x, y: v.pos.y + 1.2, z: v.pos.z }, rig.dirTo(npc.pos, 1.0), { spread: 0, range: 300 }) : null;
    out.mounted = { returned: mounted === null || (typeof mounted === 'object' && 'point' in mounted) };
    out.npcHealthEnd = npc.health;
    rig.kill([npc, n2, far]);
    if (v) G.vehicles.despawn(v);
    return out;
  });
  h.log('hitscan', JSON.stringify(hs).slice(0, 900));
  h.assert(hs.npc.ok && hs.npc.health === 100, 'NPC target spawned at 10 m with 100 hp');
  h.assert(hs.torso.hit && hs.torso.entity && hs.torso.zone === 'torso' && hs.torso.dmg === 24 && hs.torso.health === 76, 'pistol torso hit deals 24 (health ' + hs.torso.health + ', zone ' + hs.torso.zone + ')');
  h.assert(hs.torso.byPlayer && hs.torso.weapon === 'pistol' && hs.lastHit, 'damage event carries instigator / weapon; fire() returns G.combat.lastHit');
  h.assert(hs.head.hit && hs.head.zone === 'head' && hs.head.dmg >= 2 * hs.torso.dmg && hs.head.zoneEv === 'head', 'headshot multiplies damage (' + hs.head.dmg + ')');
  h.assert(hs.fireEvents === 2 && hs.gunfireStim >= 2 && hs.lastFire && hs.lastFire.player && hs.lastFire.hasOrigin && hs.lastFire.hasDir, 'weapon:fire + gunfire stimulus per shot');
  h.assert(hs.shotgun.pelletHits >= 3 && hs.shotgun.hits >= 3 && hs.shotgun.total > hs.shotgun.per * 2, 'shotgun pellets land as several hits (' + hs.shotgun.pelletHits + ' pellets, ' + hs.shotgun.total + ' dmg)');
  h.assert(hs.far.dmg > 0 && hs.far.dmg < hs.far.near, 'damage falls off with distance (70 m: ' + hs.far.dmg + ' < ' + hs.far.near + ')');
  h.assert(hs.vehicle.ok && hs.vehicle.hit && hs.vehicle.health < hs.vehicle.max, 'rifle bullets damage vehicles (' + hs.vehicle.health + '/' + hs.vehicle.max + ')');
  h.assert(hs.mounted.returned, 'vehicle-mounted fire path returns a hit object or null');

  // ---- explosives: rocket, grenade fuse, falloff ------------------------------------------------------
  const ex = await h.evalG((G) => {
    const rig = window.__rig;
    const L = window.__cmb;
    const C = G.combat;
    const W = G.weapons;
    const p = G.player;
    const out = {};
    L.explosion.length = 0;
    const truck = G.vehicles.spawn('kei_truck', { pos: rig.ahead(45, 0), yaw: rig.yaw + 1.1 });
    G.debug.advance(0.3, { render: false });
    const target = { x: truck.pos.x, y: truck.pos.y, z: truck.pos.z };
    const truckHp = truck.health;
    C.fire(p, 'rpg', rig.origin(), rig.dirTo(target, 0.8));
    out.rocketLaunched = W.projectiles.count;
    G.debug.advance(0.35, { render: false });
    out.rocketMidair = { count: W.projectiles.count, explosions: L.explosion.length };
    G.debug.advance(2.5, { render: false });
    const e = L.explosion[0];
    out.rocket = { exploded: L.explosion.length, left: W.projectiles.count, dist: e ? Math.hypot(e.x - target.x, e.z - target.z) : 999, radius: e && e.radius, byPlayer: !!(e && e.byPlayer), truckHurt: truck.health < truckHp || truck.wrecked };
    G.vehicles.despawn(truck);
    // grenade: launched by fire(), explodes after its fuse (not before)
    L.explosion.length = 0;
    C.fire(p, 'grenade', rig.origin(), rig.dirTo(rig.ahead(12, 0, 1), 0));
    out.grenadeLaunched = W.projectiles.count;
    G.debug.advance(2.0, { render: false });
    out.grenadeEarly = L.explosion.length;
    G.debug.advance(2.2, { render: false });
    out.grenade = { exploded: L.explosion.length, left: W.projectiles.count };
    // falloff: three NPCs at 1.5 / 4 / 7 m from the blast
    const c = rig.ahead(30, 6);
    const a = G.npcs.spawn({ pos: { x: c.x + 1.5, y: c.y, z: c.z }, preset: 'civilian_m' });
    const b = G.npcs.spawn({ pos: { x: c.x + 4, y: c.y, z: c.z }, preset: 'civilian_m' });
    const d = G.npcs.spawn({ pos: { x: c.x + 7, y: c.y, z: c.z }, preset: 'civilian_m' });
    G.debug.advance(0.2, { render: false });
    L.damage.length = 0;
    L.explosion.length = 0;
    const n = C.explode({ x: c.x, y: c.y + 0.5, z: c.z }, { radius: 8, damage: 100, force: 3000, instigator: p });
    const dmg = (e2) => L.damage.filter((x) => x.id === e2.id && x.kind === 'explosion').reduce((s, x) => s + x.amount, 0);
    out.falloff = { hits: n, a: dmg(a), b: dmg(b), d: dmg(d), event: L.explosion.length, stim: L.stim.explosion || 0, ragdoll: [a.state, b.state, d.state] };
    out.ttk = {};
    for (const id of ['pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'minigun']) out.ttk[id] = [10, 30, 80].map((dd) => {
      const r = C.expectedTTK(id, dd);
      return r ? { shots: r.shots, time: Math.round(r.time * 100) / 100, p: Math.round(r.hitChance * 100) / 100 } : null;
    });
    rig.kill([a, b, d]);
    return out;
  });
  h.log('explosives', JSON.stringify(ex).slice(0, 1200));
  h.assert(ex.rocketLaunched === 1 && ex.rocketMidair.count === 1 && ex.rocketMidair.explosions === 0, 'rocket is a projectile in flight (not instant)');
  h.assert(ex.rocket.exploded >= 1 && ex.rocket.left === 0 && ex.rocket.dist < 6 && ex.rocket.radius >= 6 && ex.rocket.byPlayer && ex.rocket.truckHurt, 'rocket explodes on the truck it was aimed at (' + ex.rocket.dist.toFixed(1) + ' m off) with the player as instigator');
  h.assert(ex.grenadeLaunched === 1 && ex.grenadeEarly === 0 && ex.grenade.exploded >= 1 && ex.grenade.left === 0, 'grenade explodes after its fuse, not before');
  h.assert(ex.falloff.a > ex.falloff.b && ex.falloff.b > ex.falloff.d && ex.falloff.d > 0 && ex.falloff.a <= 100, 'explosion damage falls off with distance (' + [ex.falloff.a, ex.falloff.b, ex.falloff.d].map((v) => v.toFixed(0)).join(' > ') + ')');
  h.assert(ex.falloff.event === 1 && ex.falloff.stim >= 1, 'explosion event + stimulus emitted once per blast');
  h.assert(ex.falloff.ragdoll[0] === 'ragdoll' || ex.falloff.ragdoll[0] === 'dead', 'people next to a blast are knocked down (' + ex.falloff.ragdoll.join(',') + ')');
  h.assert(ex.ttk.pistol[0] && ex.ttk.pistol[0].shots <= 6 && ex.ttk.shotgun[0].time < ex.ttk.shotgun[1].time, 'TTK model: pistol kills in ≤ 6 shots at 10 m, shotgun slower at 30 m');
  const ttkRows = Object.entries(ex.ttk).map(([id, r]) => id.padEnd(8) + r.map((x) => (x ? x.shots + 'sh/' + x.time + 's/p' + x.p : '-').padEnd(16)).join(''));
  h.log('TTK (10/30/80 m): ' + ttkRows.join(' | '));

  // ---- taser, gravity gun, paint, lock-on --------------------------------------------------------------
  const sp = await h.evalG((G) => {
    const rig = window.__rig;
    const C = G.combat;
    const W = G.weapons;
    const p = G.player;
    const out = {};
    // taser → stun (ragdoll)
    const n = rig.npc(5, 0);
    G.debug.advance(0.2, { render: false });
    C.fire(p, 'taser', rig.origin(), rig.dirTo(n.pos, 1.0), { spread: 0 });
    G.debug.advance(0.1, { render: false });
    out.taser = { state: n.state, stunned: n.stunnedUntil > G.time.now, alive: n.alive, health: n.health };
    rig.kill([n]);
    // gravity gun: grab a dynamic prop, hold it up, launch it
    const prop = G.props.spawn('traffic_cone', rig.ahead(3, 0, 0.3), 0, { dynamic: true });
    G.debug.advance(0.4, { render: false });
    const ground = prop ? prop.pos.y : 0;
    const grabbed = prop ? W.gravity.grab(p, rig.origin(), rig.dirTo(prop.pos, 0.2), 24) : false;
    G.debug.advance(0.7, { render: false });
    out.grav = { prop: !!prop, grabbed, held: W.gravity.held === prop || (!!W.gravity.held && !!prop && W.gravity.held === prop.body), lift: prop ? prop.pos.y - ground : 0 };
    if (grabbed) {
      W.gravity.beginCharge();
      W.gravity.charge = 1;
      W.gravity.launch();
      G.debug.advance(0.12, { render: false });
      const lv = prop.body && prop.body.isValid() ? prop.body.linvel() : { x: 0, y: 0, z: 0 };
      out.grav.speedAlong = lv.x * rig.fx + lv.z * rig.fz;
      out.grav.released = !W.gravity.held;
      out.grav.thrown = C.stats().thrown;
    }
    // paint gun → paint decal on the ground
    const before = G.decals.stats().decals;
    const paintHit = C.fire(p, 'paint_gun', rig.origin(), rig.dirTo(rig.ahead(4, 0, -1.2), 0), { spread: 0 });
    out.paint = { hit: !!paintHit, decals: G.decals.stats().decals - before };
    // lock-on: nearest valid target in the cone; friendlies and walls excluded
    const a = rig.npc(8, 0.5);
    const b = rig.npc(20, -3);
    G.debug.advance(0.2, { render: false });
    p.aimTarget = null;
    const lo = { range: 45, angle: 0.42, force: true };
    out.lock = { first: C.lockOnTarget(p, lo) === a };
    a.friendly = true;
    out.lock.friendly = C.lockOnTarget(p, lo) === b;
    a.friendly = false;
    const Rp = G.physics.RAPIER;
    const wallPos = rig.ahead(4, 0.3, 1.2);
    const wall = G.physics.addBody({ type: 'fixed', pos: wallPos, rot: rig.yaw, colliders: [Rp.ColliderDesc.cuboid(0.5, 1.2, 0.1)] });
    out.lock.wall = C.lockOnTarget(p, lo) === b;
    G.physics.remove(wall);
    // tap on empty space cycles, tap on a person locks it
    p.aiming = true;
    G.events.emit('tap:world', { point: b.pos, entity: b, screen: { x: 100, y: 100 } });
    out.lock.tap = p.aimTarget === b;
    p.aiming = false;
    p.aimTarget = null;
    out.aim = {};
    const dir = new G.renderer.THREE.Vector3();
    C.aimFor(a, p, 'pistol', dir, { skill: 1, lead: false });
    const want = rig.dirTo(a.pos, 1.0);
    out.aim.dot = -(dir.x * want.x + dir.y * want.y + dir.z * want.z);
    out.aim.near = C.hitChance('rifle', 10, { skill: 0.7 });
    out.aim.far = C.hitChance('rifle', 80, { skill: 0.7 });
    out.aim.sees = C.canSee(a, p);
    rig.kill([a, b]);
    return out;
  });
  h.log('special', JSON.stringify(sp).slice(0, 900));
  h.assert(sp.taser.state === 'ragdoll' && sp.taser.stunned && sp.taser.alive, 'taser knocks the target down without killing it');
  h.assert(sp.grav.prop && sp.grav.grabbed && sp.grav.held && sp.grav.lift > 0.5, 'gravity gun grabs a dynamic prop and lifts it (' + sp.grav.lift.toFixed(2) + ' m)');
  h.assert(sp.grav.speedAlong > 8 && sp.grav.released && sp.grav.thrown >= 1, 'gravity gun launches the prop along the aim (' + (sp.grav.speedAlong || 0).toFixed(1) + ' m/s) and tracks it as thrown');
  h.assert(sp.paint.hit && sp.paint.decals >= 1, 'paint gun leaves a paint decal');
  h.assert(sp.lock.first && sp.lock.friendly && sp.lock.wall, 'lock-on picks the nearest target in the cone, skips friendlies and targets behind walls');
  h.assert(sp.lock.tap, 'tapping a person while aiming locks it');
  h.assert(sp.aim.dot > 0.97 && sp.aim.near > sp.aim.far && sp.aim.sees, 'NPC aim model points at the target; hit chance drops with distance (' + sp.aim.near.toFixed(2) + ' → ' + sp.aim.far.toFixed(2) + ')');

  // ---- pickups, wheel ------------------------------------------------------------------------------
  const pk = await h.evalG((G) => {
    const rig = window.__rig;
    const W = G.weapons;
    const I = G.inventory;
    const p = G.player;
    const out = {};
    const money0 = G.economy.money;
    const m = W.spawnPickup('money', rig.ahead(0.5), { amount: 500 });
    out.moneyEntity = !!(m && m.type === 'pickup' && m.alive);
    out.moneyCollected = m && m.collect(p);
    out.moneyDelta = G.economy.money - money0;
    out.moneyGone = !!m && m.alive === false;
    const w = W.spawnPickup('weapon', rig.ahead(0.5), { weapon: 'rifle', ammo: 60 });
    out.weaponLabel = w && w.name;
    out.weaponInteractions = w && w.getInteractions ? w.getInteractions() : null;
    out.weaponCollected = w && w.collect(p);
    out.hasRifle = I.has('rifle');
    out.rifleAmmo = I.ammo('rifle');
    const aBefore = I.ammo('rifle');
    const a = W.spawnPickup('ammo', rig.ahead(0.5), { weapon: 'rifle', amount: 30 });
    out.ammoCollected = a && a.collect(p);
    out.ammoDelta = I.ammo('rifle') - aBefore;
    p.health = 50;
    const hp = W.spawnPickup('health', rig.ahead(0.5), { amount: 30 });
    out.healthCollected = hp && hp.collect(p);
    out.healthAfter = p.health;
    const far = W.spawnPickup('armor', rig.ahead(60), { amount: 25, life: 0.5 });
    G.debug.advance(0.8, { render: false });
    out.expired = !!far && far.alive === false;
    out.count = W.pickups.count;
    // weapon wheel
    out.wheel = {};
    const handle = W.openWheel();
    out.wheel.opened = !!handle && !!G.ui.activeWheel;
    out.wheel.scale = G.time.scale;
    if (handle) handle.select('pistol');
    G.debug.advance(0.2, { render: false });
    out.wheel.current = I.current;
    out.wheel.closed = !G.ui.activeWheel && !W.activeWheel;
    out.wheel.scaleAfter = G.time.scale;
    return out;
  });
  h.log('pickups', JSON.stringify(pk).slice(0, 700));
  h.assert(pk.moneyEntity && pk.moneyCollected && pk.moneyDelta === 500 && pk.moneyGone, 'money pickup adds ¥500 and disappears');
  h.assert(pk.weaponLabel === 'アサルトライフル' && Array.isArray(pk.weaponInteractions) === false, 'weapon pickup is named after the weapon and auto-collects');
  h.assert(pk.weaponCollected && pk.hasRifle && pk.rifleAmmo === 60, 'weapon pickup gives the weapon with its ammo (' + pk.rifleAmmo + ')');
  h.assert(pk.ammoCollected && pk.ammoDelta === 30, 'ammo pickup adds reserve rounds');
  h.assert(pk.healthCollected && pk.healthAfter === 80, 'health pickup heals (' + pk.healthAfter + ')');
  h.assert(pk.expired, 'pickups expire after their life');
  h.assert(pk.wheel.opened && pk.wheel.scale < 1, 'weapon wheel opens with slow motion');
  h.assert(pk.wheel.current === 'pistol' && pk.wheel.closed && pk.wheel.scaleAfter === 1, 'selecting on the wheel equips and closes it (scale ' + pk.wheel.scaleAfter + ')');

  // ---- every weapon through G.weapons.use + the real trigger ----------------------------------------------
  const all = await h.evalG((G, ids) => {
    const rig = window.__rig;
    const W = G.weapons;
    const I = G.inventory;
    const L = window.__cmb;
    const p = G.player;
    const out = { used: {}, errors: 0, modelIds: [], melee: {} };
    let dummy = null;
    // a target 9 m ahead that survives every weapon (the loop checks firing, not killing); it is
    // replaced when a weapon knocked it away or scared it off, so every weapon has something to aim at
    const freshDummy = () => {
      const at = rig.ahead(9, 0);
      if (dummy && dummy.alive !== false && dummy.state === 'idle' && Math.hypot(dummy.pos.x - at.x, dummy.pos.z - at.z) < 1.5) return;
      if (dummy) rig.kill([dummy]);
      dummy = rig.npc(9, 0);
      G.debug.advance(0.2, { render: false });
      dummy.maxHealth = dummy.health = 1e6;
    };
    const errs0 = G.debug.errors.length;
    for (const id of ids) {
      freshDummy();
      I.give(id);
      I.equip(id);
      G.debug.advance(0.1, { render: true });
      if (W.model) out.modelIds.push(W.model.id || id);
      p.aimTarget = dummy;
      p.setLockTarget && p.setLockTarget(dummy);
      let n = 0;
      for (let i = 0; i < 3; i++) {
        if (W.use(p)) n++;
        G.debug.advance(0.45, { render: false });
      }
      out.used[id] = n;
      G.debug.advance(0.5, { render: true });
    }
    // melee through the player trigger: fists on a close target (the molotov / flamethrower pools
    // would make a fresh NPC run from the fire before the punch lands)
    if (G.fire && G.fire.clear) G.fire.clear(true);
    p.teleport(rig.X0, NaN, rig.Z0, rig.yaw); // a close blast may have pushed the player off the mark
    G.cameraRig.yaw = rig.yaw;
    G.debug.advance(0.3, { render: false });
    const close = rig.npc(1.3, 0.2);
    G.debug.advance(0.2, { render: false });
    I.equip('fist');
    const h0 = close.health;
    G.input.simulate({ buttons: { attack: true } });
    G.debug.advance(0.05, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.6, { render: false });
    out.melee = { before: h0, after: close.health, stim: L.stim.melee || 0 };
    // ranged through the player trigger: rifle, auto, held 0.5 s
    I.equip('rifle');
    I.addAmmo('rifle', 60);
    W.reload('rifle');
    G.debug.advance(2.5, { render: false });
    const clip0 = I.clip('rifle');
    freshDummy();
    p.aimTarget = dummy;
    const fire0 = L.fire;
    G.input.simulate({ buttons: { attack: true } });
    G.debug.advance(0.5, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.3, { render: false });
    out.trigger = { shots: L.fire - fire0, clipUsed: clip0 - I.clip('rifle'), hurt: dummy.health < 1e6 || dummy.alive === false };
    out.errors = G.debug.errors.length - errs0;
    out.errorMsgs = G.debug.errors.slice(errs0).map((e) => e.system + ': ' + e.msg).slice(0, 5);
    out.stats = { weapons: W.stats(), combat: G.combat.stats() };
    rig.kill([dummy, close]);
    W.clear();
    I.equip('fist');
    G.input.simulate(null);
    return out;
  }, WEAPON_IDS);
  h.log('all weapons', JSON.stringify(all).slice(0, 1200));
  h.assert(all.errors === 0, 'no errors while using every weapon (' + all.errorMsgs.join(' | ') + ')');
  // minigun needs the held trigger to spin up, the gravity gun needs a dynamic body in the aim (tested above)
  const notUsed = WEAPON_IDS.filter((id) => id !== 'minigun' && id !== 'gravity_gun' && !(all.used[id] > 0));
  h.assert(notUsed.length === 0, 'G.weapons.use fires every weapon (not used: ' + notUsed.join(',') + ')');
  h.assert(all.modelIds.length >= WEAPON_IDS.length - 1, 'a weapon model is attached to the hand for every weapon but fists (' + all.modelIds.length + ')');
  h.assert(all.melee.after < all.melee.before && all.melee.stim >= 1, 'attack button → fist hit (' + all.melee.before + ' → ' + all.melee.after + ')');
  h.assert(all.trigger.shots >= 3 && all.trigger.clipUsed >= 3 && all.trigger.clipUsed === all.trigger.shots, 'held attack fires the rifle through the player trigger and spends the magazine (' + all.trigger.shots + ' shots)');

  // ---- two-handed hold geometry (rendered every frame: debug.advance alone leaves the character on its
  // offscreen LOD, which has no hand IK) ---------------------------------------------------------------
  const pose = await h.evalG((G) => {
    const p = G.player;
    const THREE = G.renderer.THREE;
    G.inventory.give('rifle');
    G.inventory.equip('rifle');
    G.input.simulate({ buttons: { aim: true } });
    G.debug.advance(0.3, { render: true });
    for (let i = 0; i < 40; i++) G.debug.advance(1 / 60, { render: true });
    const ch = p.character;
    const m = G.weapons.model;
    const w = (o) => o.getWorldPosition(new THREE.Vector3());
    const hR = w(ch.bone('handR'));
    const hL = w(ch.bone('handL'));
    const mz = w(m.muzzle);
    const axis = mz.clone().sub(hR);
    const len = axis.length();
    axis.normalize();
    const rel = hL.clone().sub(hR);
    const t = Math.max(0, Math.min(len, rel.dot(axis)));
    const offAxis = rel.clone().sub(axis.clone().multiplyScalar(t)).length();
    const o = new THREE.Vector3();
    const d = new THREE.Vector3();
    p.getAim(o, d);
    const q = new THREE.Quaternion();
    m.group.getWorldQuaternion(q);
    const barrel = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    G.input.simulate(null);
    return { lod: ch.lod, offAxis: +offAxis.toFixed(3), along: +t.toFixed(2), len: +len.toFixed(2), barrelDot: +barrel.dot(d).toFixed(3), handRHeight: +(hR.y - p.pos.y).toFixed(2) };
  });
  h.log('pose', JSON.stringify(pose));
  h.assert(pose.barrelDot > 0.97, 'aimed rifle barrel follows the aim direction (dot ' + pose.barrelDot + ')');
  h.assert(pose.offAxis < 0.14 && pose.along > 0.1, 'support hand rests on the rifle (' + pose.offAxis + ' m off the barrel axis, ' + pose.along + ' m ahead of the trigger hand)');

  await h.reset();
  await h.evalG((G) => {
    if (window.__cmbOff) window.__cmbOff();
    G.weapons.clear();
    G.player.aimTarget = null;
    G.player.health = G.player.maxHealth || 100;
  });
  h.log('combat scenario done in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
};
