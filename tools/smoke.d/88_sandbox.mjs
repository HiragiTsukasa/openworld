// Sandbox + gadgets (G.sandbox / G.gadgets; src/gameplay/sandbox.js, gadgets.js, sbx_*.js):
// every vehicle id / NPC preset × mode / animal / prop / structure spawns within the caps, each
// body cheat is measurable (jump height, gravity air time, sprint distance, invincibility,
// stamina, size, flight, noclip, slow motion, police), world tools, the creative phone app
// renders every tab, build place → save → load round-trip, inspector clone/delete, the
// jetpack climbs, the grapple pulls to a wall, the glider sustains flight, the drone flies with
// its own camera and returns, every chaos effect starts, stays bounded and cleans up.
//
// Stage: open ground in front of the airport runway (from G.world.sites, never hard-coded).

export const timeout = 420;

export default async (page, h) => {
  // ---- setup --------------------------------------------------------------------------------------------
  const setup = await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(0);
    if (G.traffic && G.traffic.clear) G.traffic.clear();
    G.npcs.ambient = false;
    if (G.animals && G.animals.clear) G.animals.clear();
    G.sandbox.reset();
    G.gadgets.reset();
    G.debug.seedRandom(88);
    G.debug.setTime(13);
    G.debug.setWeather('clear');
    if (G.police) G.police.reset();
    const R = G.world.sites && G.world.sites.runway;
    const yaw = R ? R.yaw : 0;
    const X0 = R ? R.x - Math.sin(yaw) * 250 : G.world.spawnPoint.x;
    const Z0 = R ? R.z - Math.cos(yaw) * 250 : G.world.spawnPoint.z;
    const at = (d, side, y) => ({ x: X0 + Math.sin(yaw) * d - Math.cos(yaw) * side, y: y === undefined ? NaN : y, z: Z0 + Math.cos(yaw) * d + Math.sin(yaw) * side });
    window.__sbx = { x: X0, z: Z0, yaw, at };
    window.__sbxHome = () => {
      const p = G.player;
      G.input.simulate(null);
      if (p.state !== 'foot') p.setState('foot');
      p.teleport(X0, NaN, Z0, yaw);
      G.cameraRig.setMode('follow');
      G.cameraRig.yaw = yaw;
      G.debug.advance(0.4, { render: false });
    };
    G.debug.teleport(X0, Z0);
    const p = G.player;
    if (p.state !== 'foot') p.respawn();
    window.__sbxHome();
    G.debug.settle(20000);
    G.debug.advance(0.3, { render: false });
    const S = G.sandbox;
    const need = ['spawn', 'clear', 'remove', 'setCheat', 'heal', 'unlockAll', 'inspect', 'act', 'openApp', 'openCatalog', 'setInspectMode', 'reset', 'stats', 'markUsed'];
    const gneed = ['equip', 'unequip', 'use', 'unlock', 'lock', 'has', 'next', 'shopItems', 'openWheel', 'scan', 'megaphone', 'placeBoombox', 'timeStop', 'placePortal', 'clearPortals', 'magnet', 'flashlight', 'grappleTo', 'stats', 'reset'];
    return {
      runway: !!R,
      missing: need.filter((k) => typeof S[k] !== 'function').concat(['place', 'undo', 'clear', 'save', 'load', 'start', 'stop'].filter((k) => typeof S.build[k] !== 'function')),
      gmissing: gneed.filter((k) => typeof G.gadgets[k] !== 'function'),
      cheats: S.cheatNames.length,
      gadgets: G.gadgets.list.length,
      chaos: S.chaos.ids,
      state: p.state,
    };
  });
  h.log('setup: ' + JSON.stringify(setup));
  h.assert(setup.missing.length === 0, 'sandbox API complete (' + setup.missing + ')');
  h.assert(setup.gmissing.length === 0, 'gadgets API complete (' + setup.gmissing + ')');
  h.assert(setup.cheats >= 18 && setup.gadgets >= 13, 'cheat + gadget catalogues');
  h.assert(setup.state === 'foot', 'player on foot at the stage');

  // ---- spawning: every vehicle id, NPC preset × mode, animal, prop, structure; caps hold -----------------
  const spawn = await h.evalG((G) => {
    const S = G.sandbox;
    const A = window.__sbx;
    S.setCheat('invincible', true);
    S.setCheat('noWanted', true);
    const bad = [];
    const ids = S.vehicleIds;
    let maxLive = 0;
    ids.forEach((id, i) => {
      const k = i % 24;
      const pos = A.at(40 + Math.floor(k / 6) * 45, (k % 6 - 2.5) * 36);
      const v = S.spawn('vehicle', id, { pos, yaw: A.yaw });
      if (!v || !v.def || v.def.id !== id) bad.push(id);
      maxLive = Math.max(maxLive, S.stats().byKind.vehicle || 0);
    });
    G.debug.advance(0.5, { render: false });
    const vehicles = { ids: ids.length, bad, maxLive, live: S.stats().byKind.vehicle || 0, inWorld: G.vehicles.list.length };
    S.clear();
    G.debug.advance(0.2, { render: false });
    vehicles.afterClear = G.vehicles.list.length;
    // NPCs: every preset (rotating the modes), then each mode once more
    const nbad = [];
    S.npcPresets.forEach(([id], i) => {
      const mode = S.npcModes[i % S.npcModes.length][0];
      const n = S.spawn('npc', id, { pos: A.at(10 + (i % 6) * 3, ((i / 6) | 0) * 3 - 6), mode });
      if (!n || n.sbxMode !== mode) nbad.push(id + ':' + mode);
    });
    for (const [mode] of S.npcModes) for (let j = 0; j < 3; j++) S.spawn('npc', 'civilian_m', { pos: A.at(30 + j * 2, -10), mode });
    G.debug.advance(1, { render: false });
    const npcs = { presets: S.npcPresets.length, bad: nbad, live: S.stats().byKind.npc || 0, dancers: G.npcs.list.filter((n) => n.sbxMode === 'dancer').length };
    S.clear();
    // animals (land kinds), one over the cap
    const kinds = S.animalKinds.map((a) => a[0]).filter((k) => k !== 'pigeon' && k !== 'seagull' && k !== 'shark');
    const abad = [];
    kinds.forEach((k, i) => {
      const a = S.spawn('animal', k, { pos: A.at(14 + (i % 4) * 4, ((i / 4) | 0) * 4 - 4) });
      if (!a) abad.push(k);
    });
    S.spawn('animal', 'dog', { pos: A.at(12, 8) });
    const flock = S.spawn('animal', 'pigeon', { pos: A.at(20, 10) });
    G.debug.advance(0.5, { render: false });
    const animals = { kinds: kinds.length, bad: abad, live: S.stats().byKind.animal || 0, flock: !!flock };
    S.clear();
    // props: every kind, then crates past the cap
    const pbad = [];
    S.propKinds.forEach((k, i) => {
      const e = S.spawn('prop', k, { pos: A.at(12 + (i % 7) * 3, ((i / 7) | 0) * 3 - 6) });
      if (!e) pbad.push(k);
    });
    for (let i = 0; i < 18; i++) S.spawn('prop', 'crate', { pos: A.at(40 + (i % 6) * 2, ((i / 6) | 0) * 2) });
    G.debug.advance(0.5, { render: false });
    const props = { kinds: S.propKinds.length, bad: pbad, live: S.stats().byKind.prop || 0 };
    // structures past the cap
    const sbad = [];
    S.structureKinds.forEach(([k], i) => {
      const e = S.spawn('structure', k, { pos: A.at(70 + (i % 4) * 8, ((i / 4) | 0) * 8 - 8) });
      if (!e) sbad.push(k);
    });
    S.spawn('structure', 'crate_stack', { pos: A.at(110, 0) });
    const structures = { kinds: S.structureKinds.length, bad: sbad, live: S.stats().byKind.structure || 0 };
    // pickups + money + weapons
    const pk = S.spawn('pickup', 'health', { pos: A.at(5, 2) });
    const m0 = G.economy ? G.economy.money : 0;
    S.spawn('money', 50000);
    const wid = G.weapons && G.weapons.ids ? G.weapons.ids.find((w) => w !== 'fist') : null;
    const wn = wid ? S.spawn('weapon', wid) : 0;
    const misc = { pickup: !!pk, money: G.economy ? G.economy.money - m0 : 50000, weapon: wid ? G.inventory.has(wid) : true, wn };
    S.clear();
    G.debug.advance(0.3, { render: false });
    return { vehicles, npcs, animals, props, structures, misc, caps: S.caps, used: S.used, errors: G.debug.errors.map((e) => e.msg).slice(0, 4) };
  });
  h.log('spawn: ' + JSON.stringify(spawn));
  const caps = spawn.caps;
  h.assert(spawn.vehicles.bad.length === 0, 'every vehicle id spawns as itself (' + spawn.vehicles.bad + ')');
  h.assert(spawn.vehicles.maxLive <= caps.vehicle && spawn.vehicles.live === Math.min(caps.vehicle, spawn.vehicles.ids), 'vehicle cap ' + caps.vehicle + ' recycles the oldest');
  h.assert(spawn.vehicles.afterClear === 0, 'clear() despawns the spawned vehicles');
  h.assert(spawn.npcs.bad.length === 0, 'every NPC preset spawns in its mode (' + spawn.npcs.bad + ')');
  h.assert(spawn.npcs.live <= caps.npc && spawn.npcs.dancers >= 1, 'NPC cap holds, dancers dance');
  h.assert(spawn.animals.bad.length === 0 && spawn.animals.live <= caps.animal && spawn.animals.flock, 'animals + flock within the cap (' + spawn.animals.bad + ')');
  h.assert(spawn.props.bad.length === 0 && spawn.props.live === caps.prop, 'every prop kind spawns, prop cap ' + caps.prop + ' (' + spawn.props.bad + ')');
  h.assert(spawn.structures.bad.length === 0 && spawn.structures.live <= caps.structure, 'structures within the cap (' + spawn.structures.bad + ')');
  h.assert(spawn.misc.pickup && spawn.misc.money >= 50000 && spawn.misc.weapon, 'pickup, money and weapon spawns');
  h.assert(spawn.used === true, 'spawning marks the save "サンドボックス使用"');

  // ---- cheats: measured ---------------------------------------------------------------------------------------
  const cheats = await h.evalG((G) => {
    const S = G.sandbox;
    const p = G.player;
    const home = window.__sbxHome;
    const step = 1 / 30;
    const jump = () => {
      home();
      const y0 = p.pos.y;
      G.input.simulate({ buttons: { jump: true } });
      let top = y0;
      let air = 0;
      let t = 0;
      let left = false;
      for (let i = 0; i < 420; i++) {
        G.debug.advance(step, { render: false });
        t += step;
        top = Math.max(top, p.pos.y);
        if (p.pos.y > y0 + 0.05) {
          left = true;
          air = t;
        } else if (left && p.grounded) break;
      }
      G.input.simulate(null);
      G.debug.advance(0.3, { render: false });
      return { h: +(top - y0).toFixed(2), air: +air.toFixed(2) };
    };
    const sprint = (sec) => {
      home();
      const x0 = p.pos.x;
      const z0 = p.pos.z;
      G.input.simulate({ move: { x: 0, y: 1 }, buttons: { sprint: true } });
      G.debug.advance(sec, { render: false });
      G.input.simulate(null);
      const d = Math.hypot(p.pos.x - x0, p.pos.z - z0);
      return +d.toFixed(1);
    };
    S.setCheat('invincible', false);
    S.setCheat('noWanted', false);
    const out = {};
    out.jump = jump();
    S.setCheat('superJump', true);
    out.superJump = jump();
    S.setCheat('superJump', false);
    S.setCheat('lowGravity', true);
    out.moonGravity = G.physics.gravityScale;
    out.moon = jump();
    S.setCheat('lowGravity', false);
    out.gravityBack = G.physics.gravityScale;
    // sprint distance + stamina
    p.stamina = 1;
    out.run = sprint(2);
    out.runStamina = +p.stamina.toFixed(3);
    S.setCheat('superSpeed', true);
    out.superRun = sprint(2);
    S.setCheat('superSpeed', false);
    S.setCheat('infiniteStamina', true);
    p.stamina = 1;
    sprint(4);
    out.infStamina = +p.stamina.toFixed(3);
    S.setCheat('infiniteStamina', false);
    // invincibility
    home();
    p.heal(1000);
    const h0 = p.health;
    out.hurt = G.combat.dealDamage(p, 20, { type: 'bullet', point: p.pos });
    out.hurtHealth = h0 - p.health;
    p.heal(1000);
    S.setCheat('invincible', true);
    const h1 = p.health;
    out.god = G.combat.dealDamage(p, 500, { type: 'explosion', point: p.pos });
    out.godHealth = h1 - p.health;
    out.godAlive = p.alive !== false;
    S.setCheat('invincible', false);
    // police
    S.setCheat('noWanted', true);
    G.police.reportCrime('murder', p.pos, { severity: 1 });
    G.debug.advance(0.5, { render: false });
    out.noWantedLevel = G.police.level;
    S.setCheat('noWanted', false);
    S.world.setWanted(3);
    out.setWanted = G.police.level;
    S.setCheat('invisible', true);
    G.debug.advance(0.3, { render: false });
    out.invisibleLevel = G.police.level;
    S.setCheat('invisible', false);
    G.police.reset();
    // size
    S.setCheat('giant', true);
    out.giant = p.scale;
    S.setCheat('tiny', true);
    out.tiny = p.scale;
    out.giantOff = S.cheats.giant;
    S.setCheat('tiny', false);
    out.normal = p.scale;
    // slow motion
    S.setCheat('slowMotion', true);
    out.slow = +G.time.scale.toFixed(2);
    S.setCheat('slowMotion', false);
    out.slowOff = +G.time.scale.toFixed(2);
    // flight: jump rises
    home();
    S.setCheat('flight', true);
    out.flyState = p.state;
    const y0 = p.pos.y;
    G.input.simulate({ buttons: { jump: true } });
    G.debug.advance(1.5, { render: false });
    out.flyRise = +(p.pos.y - y0).toFixed(1);
    G.input.simulate(null);
    G.debug.advance(0.8, { render: false });
    const y1 = p.pos.y;
    G.debug.advance(1, { render: false });
    out.flyHover = +Math.abs(p.pos.y - y1).toFixed(2);
    // noclip: a block in the way stops flight, noclip passes through it
    const A = window.__sbx;
    const blk = S.build.place('block', A.at(14, 0), A.yaw, 2.5);
    const flyAt = (noclip) => {
      S.setCheat('noclip', noclip);
      const gy = G.world.groundAt(A.x, A.z);
      p.teleport(A.x, gy + 2, A.z, A.yaw);
      if (p.state !== 'fly') p.setState('fly');
      G.cameraRig.yaw = A.yaw;
      G.debug.advance(0.3, { render: false });
      G.input.simulate({ move: { x: 0, y: 1 } });
      G.debug.advance(2.2, { render: false });
      G.input.simulate(null);
      const dx = p.pos.x - A.x;
      const dz = p.pos.z - A.z;
      return +(dx * Math.sin(A.yaw) + dz * Math.cos(A.yaw)).toFixed(1);
    };
    out.blocked = flyAt(false);
    out.noclip = flyAt(true);
    S.setCheat('noclip', false);
    out.flightAfterNoclip = S.cheats.flight;
    S.setCheat('flight', false);
    G.debug.advance(1.5, { render: false });
    out.footAgain = p.state;
    S.build.remove(blk);
    // heal + unlock everything
    p.health = 30;
    S.heal();
    out.healed = p.health;
    S.unlockAll();
    out.gadgetsOwned = G.gadgets.owned.size;
    out.active = S.stats().cheats;
    return out;
  });
  h.log('cheats: ' + JSON.stringify(cheats));
  h.assert(cheats.jump.h > 0.6 && cheats.jump.h < 3, 'a normal jump is human-sized');
  h.assert(cheats.superJump.h > cheats.jump.h * 4, 'super jump at least 4× higher');
  h.assert(Math.abs(cheats.moonGravity - 0.17) < 0.01 && cheats.gravityBack === 1, 'moon gravity sets and restores the physics gravity scale');
  h.assert(cheats.moon.air > cheats.jump.air * 1.8, 'moon gravity keeps the jump in the air much longer');
  h.assert(cheats.superRun > cheats.run * 1.6, 'super speed sprints much further');
  h.assert(cheats.infStamina > 0.98 && cheats.runStamina < 1, 'infinite stamina never drains (normal sprint does)');
  h.assert(cheats.hurt > 0 && cheats.hurtHealth > 0, 'damage hurts without the cheat');
  h.assert(cheats.god === 0 && cheats.godHealth === 0 && cheats.godAlive, 'invincible takes no damage');
  h.assert(cheats.noWantedLevel === 0, 'no-wanted ignores crimes');
  h.assert(cheats.setWanted === 3 && cheats.invisibleLevel === 0, 'wanted set + invisible clears it');
  h.assert(cheats.giant === 3 && Math.abs(cheats.tiny - 0.34) < 0.01 && cheats.giantOff === false && cheats.normal === 1, 'giant / tiny exclusive and reversible');
  h.assert(cheats.slow === 0.4 && cheats.slowOff === 1, 'slow motion scales time and releases it');
  h.assert(cheats.flyState === 'fly' && cheats.flyRise > 8 && cheats.flyHover < 0.5, 'flight rises on jump and hovers');
  h.assert(cheats.blocked < 10 && cheats.noclip > 20, 'a block stops flight, noclip passes through it');
  h.assert(cheats.flightAfterNoclip === true && cheats.footAgain === 'foot', 'flight off lands the player on foot');
  h.assert(cheats.healed >= 99 && cheats.gadgetsOwned === setup.gadgets, 'heal + unlock everything');
  h.assert(cheats.active.length === 0, 'all cheats off again');

  // ---- world tools + creative app ----------------------------------------------------------------------------
  const world = await h.evalG((G) => {
    const S = G.sandbox;
    const W = S.world;
    const out = {};
    W.setTime(21.5);
    out.hour = +G.time.hour.toFixed(2);
    W.freezeTime(true);
    G.debug.advance(20, { render: false });
    out.frozenHour = +G.time.hour.toFixed(2);
    W.freezeTime(false);
    W.setWeather('rain');
    G.debug.advance(1, { render: false });
    out.weather = G.weather ? G.weather.current || G.weather.state || G.weather.name : 'rain';
    W.setWeather('clear');
    out.gravity = {};
    for (const g of ['moon', 'zero', 'heavy', 'normal']) {
      W.setGravity(g);
      out.gravity[g] = G.physics.gravityScale;
    }
    W.setSpeed('fast');
    out.fast = G.time.scale;
    W.setSpeed('normal');
    out.normal = G.time.scale;
    W.setWanted(2);
    W.lockWanted(true);
    G.debug.advance(1, { render: false });
    out.locked = G.police.level;
    W.lockWanted(false);
    W.setWanted(0);
    out.cleared = G.police.level;
    W.setWaves(1);
    G.debug.advance(0.5, { render: false });
    out.wind = G.weather ? G.weather.windBase : 0;
    W.setWaves(null);
    W.setRiot(true);
    G.debug.advance(0.5, { render: false });
    W.setRiot(false);
    W.setTraffic(0);
    W.setPedestrians(0);
    // creative app: every tab renders
    const tabs = S.appTabs.map((t) => (typeof t === 'string' ? t : t.id));
    out.tabs = tabs;
    out.tabErrors = [];
    const e0 = G.debug.errors.length;
    for (const t of tabs) {
      S.openApp(t);
      G.debug.advance(0.2, { render: false });
      if (!(G.phone && G.phone.isOpen)) out.tabErrors.push(t + ':closed');
    }
    out.appId = G.phone ? G.phone.app : null;
    G.phone.close();
    G.debug.advance(0.3, { render: false });
    out.objectText = [];
    out.kmh = { rows: 0, bad: [] };
    for (const c of ['vehicles', 'people', 'animals', 'stunt', 'props', 'structures', 'weapons', 'items']) {
      S.openCatalog(c);
      G.debug.advance(0.2, { render: false });
      if (!G.ui.panelOpen) out.tabErrors.push(c + ':nopanel');
      // every tab of the catalogue: no '[object …]' leaking into the text
      const tabEls = [...document.querySelectorAll('.mg-lp .mg-tab')];
      const seen = [document.body.innerText];
      for (const tb of tabEls) {
        tb.click();
        G.debug.advance(0.05, { render: false });
        seen.push(document.body.innerText);
      }
      if (seen.some((t) => t.includes('[object'))) out.objectText.push(c);
      if (c === 'vehicles') {
        // km/h like the dealer (maxSpeed m/s × 3.6), seats from the seat list
        const text = seen.join('\n');
        for (const id of Object.keys(G.vehicles.defs)) {
          const d = G.vehicles.defs[id];
          const name = d.name || d.model;
          if (!name || !text.includes(name)) continue;
          const dealer = Math.round(d.maxSpeed * 3.6);
          const seats = Array.isArray(d.seats) ? d.seats.length : Number.isFinite(d.seats) ? d.seats : 1;
          const want = dealer + ' km/h · ' + seats + '人乗り';
          out.kmh.rows++;
          if (!text.includes(want)) out.kmh.bad.push(id + ':' + want);
        }
        const pico = Object.keys(G.vehicles.defs).find((id) => /ピコ/.test(G.vehicles.defs[id].model || G.vehicles.defs[id].name || ''));
        out.pico = pico ? Math.round(G.vehicles.defs[pico].maxSpeed * 3.6) : -1;
        out.picoShown = pico ? text.includes(out.pico + ' km/h') : false;
      }
      G.ui.closePanel();
      G.debug.advance(0.2, { render: false });
      if (G.phone.isOpen) G.phone.close();
    }
    G.debug.advance(0.3, { render: false });
    if (G.phone.isOpen) G.phone.close();
    out.newErrors = G.debug.errors.slice(e0).map((e) => e.msg).slice(0, 4);
    return out;
  });
  h.log('world: ' + JSON.stringify(world));
  h.assert(Math.abs(world.hour - 21.5) < 0.05 && Math.abs(world.frozenHour - 21.5) < 0.05, 'set time + freeze time');
  h.assert(world.gravity.moon < 0.2 && world.gravity.zero < 0.1 && world.gravity.heavy > 2 && world.gravity.normal === 1, 'gravity presets');
  h.assert(world.fast === 2 && world.normal === 1, 'game speed presets');
  h.assert(world.locked === 2 && world.cleared === 0, 'wanted level set / lock / clear');
  h.assert(world.wind > 20, 'storm waves raise the wind');
  h.assert(world.tabs.length >= 8 && world.tabErrors.length === 0 && world.appId === 'creative', 'creative app: every tab + catalogue opens (' + world.tabErrors + ')');
  h.assert(world.newErrors.length === 0, 'app renders without errors (' + world.newErrors + ')');
  h.assert(world.objectText.length === 0, 'catalogue text has no [object …] (' + world.objectText + ')');
  h.assert(world.kmh.rows >= 10 && world.kmh.bad.length === 0, 'vehicle catalogue km/h + seats match the dealer (' + world.kmh.rows + ' rows, ' + world.kmh.bad.slice(0, 3) + ')');
  h.assert(world.pico > 160 && world.pico < 190 && world.picoShown, 'ピコ shows ~175 km/h (' + world.pico + ')');

  // ---- build: place → save → load round-trip, undo, inspector ---------------------------------------------
  const build = await h.evalG((G) => {
    const S = G.sandbox;
    const A = window.__sbx;
    window.__sbxHome();
    S.build.clear();
    S.build.place('ramp', A.at(16, -6), A.yaw, 1);
    S.build.place('loop', A.at(40, 6), A.yaw + 0.3, 1.2);
    S.build.place('trampoline', A.at(12, 4), 0, 1);
    S.build.place('ball', A.at(20, 0), 0, 1);
    G.debug.advance(0.5, { render: false });
    const before = S.build.save();
    const snap = G.save.collect();
    const data = { sandbox: snap.data.sandbox, gadgets: snap.data.gadgets };
    const json = JSON.stringify(data);
    S.build.clear();
    const cleared = S.build.list.length;
    G.save.apply({ data: JSON.parse(json) });
    G.debug.advance(0.8, { render: false });
    const after = S.build.save();
    const same = before.length === after.length && before.every((r, i) => r[0] === after[i][0] && Math.hypot(r[1] - after[i][1], r[3] - after[i][3]) < (r[0] === 'ball' ? 4 : 0.05) && Math.abs(r[4] - after[i][4]) < 0.01 && r[5] === after[i][5]);
    // undo the most recent placement
    const n0 = S.build.list.length;
    S.build.place('wall', A.at(8, 0), A.yaw, 1);
    const n1 = S.build.list.length;
    S.build.undo();
    const n2 = S.build.list.length;
    // inspector: clone / huge / freeze / delete on a spawned car
    const v = S.spawn('vehicle', 'sedan', { pos: A.at(10, -12), yaw: A.yaw });
    G.debug.advance(0.3, { render: false });
    const vc0 = G.vehicles.list.length;
    S.act('clone', v);
    const vc1 = G.vehicles.list.length;
    S.act('freeze', v);
    S.act('huge', v);
    S.inspect(v);
    G.debug.advance(0.3, { render: false });
    const panel = G.ui.panelOpen;
    G.ui.closePanel();
    S.act('delete', v);
    G.debug.advance(0.2, { render: false });
    const gone = G.vehicles.list.indexOf(v) < 0;
    S.clear();
    S.build.clear();
    return { rows: same ? null : [before, after], before: before.length, cleared, after: after.length, same, used: data.sandbox.used, json: json.length, n0, n1, n2, vc0, vc1, panel, gone };
  });
  h.log('build: ' + JSON.stringify(build));
  h.assert(build.before === 4 && build.cleared === 0 && build.after === 4 && build.same, 'build pieces survive a save → load round-trip');
  h.assert(build.used === true, 'the save carries the sandbox-used mark');
  h.assert(build.n1 === build.n0 + 1 && build.n2 === build.n0, 'undo removes the last placement');
  h.assert(build.vc1 === build.vc0 + 1 && build.panel && build.gone, 'inspector clone / panel / delete');

  // ---- gadgets: jetpack, grapple, glider, drone, tools -----------------------------------------------------------
  const gad = await h.evalG((G) => {
    const S = G.sandbox;
    const GD = G.gadgets;
    const p = G.player;
    const A = window.__sbx;
    const out = {};
    S.setCheat('invincible', true);
    // shop / inventory hooks
    GD.lock('jetpack');
    out.lockedEquip = GD.equip('jetpack');
    out.shop = GD.shopItems().length;
    GD.unlock('jetpack');
    // jetpack climbs
    window.__sbxHome();
    out.equip = GD.equip('jetpack');
    const y0 = p.pos.y;
    out.jpUse = GD.use();
    G.input.simulate({ buttons: { jump: true } });
    G.debug.advance(2, { render: false });
    G.input.simulate(null);
    out.jpState = p.state;
    out.jpRise = +(p.pos.y - y0).toFixed(1);
    out.fuel = +GD.fuel.toFixed(2);
    GD.use();
    G.debug.advance(3, { render: false });
    out.jpLanded = p.state;
    // grapple pulls to a wall
    window.__sbxHome();
    const blk = S.build.place('block', A.at(30, 0), A.yaw, 2);
    G.debug.advance(0.3, { render: false });
    const gy = G.world.groundAt(A.x, A.z);
    const face = A.at(30 - 4 - 0.05, 0, gy + 4);
    GD.equip('grapple');
    const d0 = Math.hypot(face.x - p.pos.x, face.z - p.pos.z);
    out.grOk = GD.grappleTo(face, { x: -Math.sin(A.yaw), y: 0, z: -Math.cos(A.yaw) });
    let dmin = d0;
    let gst = '';
    for (let i = 0; i < 60; i++) {
      G.debug.advance(1 / 30, { render: false });
      if (!gst && p.state === 'grapple') gst = 'grapple';
      dmin = Math.min(dmin, Math.hypot(face.x - p.pos.x, face.z - p.pos.z));
    }
    out.grapple = { d0: +d0.toFixed(1), dmin: +dmin.toFixed(1), state: gst, pulls: GD.stats().grapple.pulls };
    if (p.state === 'grapple') p.setState('foot');
    G.debug.advance(2, { render: false });
    S.build.remove(blk);
    // glider sustains flight from 160 m
    window.__sbxHome();
    const g0 = G.world.groundAt(A.x, A.z);
    p.teleport(A.x, g0 + 160, A.z, A.yaw);
    G.debug.advance(0.3, { render: false });
    GD.equip('glider');
    out.glUse = GD.use();
    const sy = p.pos.y;
    let glideT = 0;
    for (let i = 0; i < 80; i++) {
      G.debug.advance(0.1, { render: false });
      if (p.state !== 'glide') break;
      glideT += 0.1;
    }
    out.glide = { t: +glideT.toFixed(1), drop: +(sy - p.pos.y).toFixed(1), dist: +Math.hypot(p.pos.x - A.x, p.pos.z - A.z).toFixed(0), speed: GD.stats().move.glide.speed };
    if (p.state === 'glide') GD.use();
    G.debug.advance(4, { render: false });
    if (p.state === 'parachute') G.debug.advance(10, { render: false });
    // drone: own camera, flies, returns
    window.__sbxHome();
    GD.equip('drone');
    out.drUse = GD.use();
    G.debug.advance(0.4, { render: false });
    out.drState = p.state;
    out.drCam = G.cameraRig.mode;
    const dy0 = GD.stats().drone.pos.y;
    G.input.simulate({ move: { x: 0, y: 0.5 }, buttons: { jump: true } });
    G.debug.advance(1.5, { render: false });
    G.input.simulate(null);
    const ds = GD.stats().drone;
    out.drRise = +(ds.pos.y - dy0).toFixed(1);
    out.drPlayerMoved = +Math.hypot(p.pos.x - A.x, p.pos.z - A.z).toFixed(1);
    GD.use();
    G.debug.advance(0.5, { render: false });
    out.drBack = p.state;
    out.drCamBack = G.cameraRig.mode;
    out.drActive = GD.stats().drone.active;
    // tools: scanner, boombox, time watch, portals, magnet, skates, hoverboard
    window.__sbxHome();
    GD.equip('scanner');
    out.scan = GD.use();
    GD.equip('boombox');
    out.boombox = GD.use();
    G.debug.advance(0.3, { render: false });
    out.boomboxCount = GD.stats().tools.boombox.count;
    GD.equip('timewatch');
    GD.use();
    out.slow = +G.time.scale.toFixed(2);
    G.debug.advance(8, { render: false });
    out.slowAfter = +G.time.scale.toFixed(2);
    out.cooldown = GD.stats().tools.timestop.cooldown > 0;
    GD.equip('portal');
    const pa = A.at(6, -3, g0 + 1.5);
    const pb = A.at(40, 3, g0 + 1.5);
    const n = { x: -Math.sin(A.yaw), y: 0, z: -Math.cos(A.yaw) };
    GD.placePortal({ point: pa, normal: n });
    GD.placePortal({ point: pb, normal: n });
    const pt = GD.stats().tools.portal;
    out.portals = pt.a && pt.b;
    GD.equip('magnet');
    const crates = [];
    for (let i = 0; i < 3; i++) crates.push(S.spawn('prop', 'crate', { pos: A.at(5 + i, 1) }));
    G.debug.advance(0.3, { render: false });
    GD.use();
    G.debug.advance(0.6, { render: false });
    out.magnetHeld = GD.stats().tools.magnet.held;
    GD.unequip();
    out.magnetOff = GD.stats().tools.magnet.on;
    for (const c of crates) if (c) S.remove(c); // dropped crates would block the skate lane
    for (const id of ['skates', 'hoverboard']) {
      window.__sbxHome();
      GD.equip(id);
      GD.use();
      G.input.simulate({ move: { x: 0, y: 1 } });
      G.debug.advance(2, { render: false });
      G.input.simulate(null);
      out[id] = { state: p.state, speed: GD.stats().move.ground.speed };
      GD.use();
      G.debug.advance(0.3, { render: false });
    }
    // saved gadget ownership + equipped
    GD.equip('jetpack');
    const gs = G.save.collect().data.gadgets;
    out.saved = gs && gs.owned ? gs.owned.length : 0;
    out.savedCurrent = gs ? gs.current : null;
    GD.unequip();
    GD.reset();
    S.clear();
    S.setCheat('invincible', false);
    window.__sbxHome();
    out.after = GD.stats().tools;
    out.errors = G.debug.errors.map((e) => e.msg).slice(0, 4);
    return out;
  });
  h.log('gadgets: ' + JSON.stringify(gad));
  h.assert(gad.lockedEquip === false && gad.shop === setup.gadgets, 'locked gadgets need unlocking; every gadget is a shop item');
  h.assert(gad.equip && gad.jpUse && gad.jpState === 'jetpack' && gad.jpRise > 5 && gad.fuel < 1, 'jetpack gains altitude and burns fuel');
  h.assert(gad.jpLanded === 'foot', 'jetpack off → lands on foot');
  h.assert(gad.grOk && gad.grapple.state === 'grapple' && gad.grapple.dmin < 3 && gad.grapple.d0 > 20, 'grapple pulls the player to the wall');
  h.assert(gad.glUse && gad.glide.t >= 7.9 && gad.glide.drop < 130 && gad.glide.dist > 120, 'glider sustains flight (' + JSON.stringify(gad.glide) + ')');
  h.assert(gad.drUse && gad.drState === 'drone' && gad.drCam === 'free' && gad.drRise > 2 && gad.drPlayerMoved < 1, 'drone flies on its own camera, the player stays');
  h.assert(gad.drBack === 'foot' && gad.drCamBack === 'follow' && gad.drActive === false, 'drone exit restores the player + camera');
  h.assert(gad.scan && gad.boombox && gad.boomboxCount === 1, 'scanner + boombox');
  h.assert(gad.slow < 0.5 && gad.slowAfter === 1 && gad.cooldown, 'time watch slows time, ends, cools down');
  h.assert(gad.portals, 'portal pair placed');
  h.assert(gad.magnetHeld >= 1 && gad.magnetOff === false, 'magnet glove grabs props, unequip drops them');
  h.assert(gad.skates.state === 'skate' && gad.skates.speed > 4 && gad.hoverboard.state === 'hoverboard' && gad.hoverboard.speed > 4, 'skates + hoverboard ride');
  h.assert(gad.saved === setup.gadgets && gad.savedCurrent === 'jetpack', 'gadget ownership + equipped gadget saved');
  h.assert(gad.after.boombox.count === 0 && !gad.after.portal.a && !gad.after.magnet.on, 'gadget reset cleans up');
  h.assert(gad.errors.length === 0, 'no errors so far (' + gad.errors + ')');

  // ---- chaos: each effect starts, stays bounded, cleans up --------------------------------------------------------
  const chaos = await h.evalG((G) => {
    const S = G.sandbox;
    const C = S.chaos;
    const A = window.__sbx;
    const p = G.player;
    S.setCheat('invincible', true);
    const res = {};
    for (const id of C.ids) {
      window.__sbxHome();
      if (!p.alive) p.respawn();
      if (id === 'chain') for (let i = 0; i < 3; i++) S.spawn('vehicle', 'sedan', { pos: A.at(18 + i * 8, 10), yaw: A.yaw });
      if (id === 'antigrav') {
        for (let i = 0; i < 4; i++) S.spawn('prop', 'barrel', { pos: A.at(14, i * 1.5 - 2) });
        for (let i = 0; i < 2; i++) S.spawn('npc', 'tourist', { pos: A.at(16, i * 2 + 2) });
      }
      G.debug.advance(0.3, { render: false });
      const v0 = G.vehicles.list.length;
      const n0 = G.npcs.list.length;
      const st = C.start(id, id === 'meteor' || id === 'meteors' || id === 'antigrav' ? { pos: A.at(id === 'antigrav' ? 14 : 70, 0) } : undefined);
      let peak = { list: 0, meteors: 0, queue: 0, held: 0, bodies: 0 };
      let kaiju = false;
      for (let i = 0; i < 12; i++) {
        G.debug.advance(0.5, { render: false });
        const s = C.stats()[id];
        if (!s) break;
        for (const k in peak) peak[k] = Math.max(peak[k], s[k]);
        kaiju = kaiju || s.kaiju;
      }
      const running = C.isActive(id);
      C.stop(id);
      G.debug.advance(0.5, { render: false });
      if (id === 'chain' || id === 'antigrav') S.clear();
      G.debug.advance(0.2, { render: false });
      res[id] = { started: !!st, running, peak, kaiju, stopped: !C.isActive(id), dv: G.vehicles.list.length - (id === 'chain' ? v0 - 3 : v0), dn: G.npcs.list.length - n0 };
    }
    // starting everything at once and stopping all
    let all = 0;
    for (const id of C.ids) if (C.start(id, { pos: A.at(80, 0) })) all++;
    G.debug.advance(2, { render: false });
    const running = C.active.length;
    C.stop();
    G.debug.advance(0.5, { render: false });
    S.setCheat('invincible', false);
    G.debug.advance(0.5, { render: false });
    return { res, all, running, ids: C.ids.length, left: C.active.length, v: G.vehicles.list.length, n: G.npcs.list.length, alive: p.alive !== false, errors: G.debug.errors.map((e) => e.msg).slice(0, 4) };
  });
  h.log('chaos: ' + JSON.stringify(chaos));
  for (const id in chaos.res) {
    const r = chaos.res[id];
    h.assert(r.started && r.stopped, 'chaos ' + id + ' starts and stops');
    h.assert(r.dv <= 0 && r.dn <= 0, 'chaos ' + id + ' leaves no spawned vehicles / NPCs behind (' + r.dv + ', ' + r.dn + ')');
  }
  const R = chaos.res;
  h.assert(R.vehicleRain && R.vehicleRain.peak.list >= 4 && R.vehicleRain.peak.list <= 14, 'vehicle rain bounded at 14');
  h.assert(R.ufo && R.ufo.peak.list === 3, 'three UFOs');
  h.assert(R.zombies && R.zombies.peak.list >= 1 && R.zombies.peak.list <= 16, 'zombies bounded at 16');
  h.assert(R.kaiju && R.kaiju.kaiju, 'kaiju appears');
  h.assert(R.meteors && R.meteors.peak.meteors <= 10, 'meteor shower bounded');
  h.assert(R.chain && R.chain.peak.queue <= 18, 'chain reaction bounded');
  h.assert(R.antigrav && R.antigrav.peak.bodies >= 1 && R.antigrav.peak.bodies <= 48 && R.antigrav.peak.held >= 1 && R.antigrav.peak.held <= 12, 'anti-gravity bubble lifts a bounded number of bodies + people');
  h.assert(chaos.all === chaos.ids && chaos.running >= chaos.ids - 2 && chaos.left === 0, 'every effect can run at once and stop() ends them all');
  h.assert(chaos.alive, 'the player survives the chaos test');
  h.assert(chaos.errors.length === 0, 'no errors (' + chaos.errors + ')');

  // ---- leave the world as found -------------------------------------------------------------------------------------
  await h.evalG((G) => {
    G.sandbox.reset();
    G.gadgets.reset();
    G.input.simulate(null);
    G.cameraRig.setMode('follow');
    if (G.player.state !== 'foot') G.player.respawn();
    G.npcs.ambient = true;
    if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(1);
    if (G.police) G.police.reset();
    delete window.__sbx;
    delete window.__sbxHome;
  });
};
