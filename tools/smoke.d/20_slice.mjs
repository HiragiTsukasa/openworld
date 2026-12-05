// Gameplay slice scenario: player on foot (walk / jump), driving a car (enter, throttle, steer,
// exit), every vehicle definition spawns, every character state plays, gameplay stubs behave and
// the G.ui surface never throws.

export const timeout = 900;

export default async (page, h) => {
  // ---- a clean, flat test area ---------------------------------------------------------------
  // Works on the temporary flat test scene and on the real world: find level ground near the
  // spawn point with the public queries when they exist.
  const base = await h.evalG((G) => {
    G.vehicles.clear();
    const p = G.player;
    if (p.state === 'dead' || p.state === 'busted') p.respawn();
    p.setInvincible(true);
    let x = 0;
    let z = -40; // open part of the flat test scene, facing away from its boxes
    let yaw = Math.PI;
    const w = G.world;
    if (w && w.spawnPoint && Number.isFinite(w.spawnPoint.x)) {
      x = w.spawnPoint.x;
      z = w.spawnPoint.z;
      yaw = w.spawnPoint.yaw || 0;
      // a lane with a long, straight, kerb-free stretch ahead whose corridor (the lane plus the
      // carriageway to its right, where the test steers) is verified clear of colliders; the
      // runway is the fallback (open, flat, kilometres long)
      const D = G.debug;
      let spot = D.findDriveSpot ? D.findDriveSpot(x, z, { length: 110, left: 1.2, right: 6.5 }) : null;
      const rw = w.sites && w.sites.runway;
      if (!spot && rw && D.findDriveSpot) spot = D.findDriveSpot(rw.x, rw.z, { length: 110, left: 6, right: 6.5, types: ['runway', 'taxiway'], traffic: false });
      if (spot) {
        G.__sliceSpot = spot.type + ' lane ' + spot.lane;
        x = spot.x;
        z = spot.z;
        yaw = spot.yaw;
      }
    }
    G.debug.teleport(x, z);
    p.teleport(x, NaN, z, yaw);
    G.cameraRig.setMode('follow');
    G.input.setContext('foot');
    G.__sliceBase = { x, z, yaw };
    return { x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw, state: p.state, hasChar: !!p.character, type: p.type, spot: G.__sliceSpot || null };
  });
  h.log('test base', base.spot, Math.round(base.x), Math.round(base.z));
  await h.settle();
  await h.advance(0.5, { render: false });
  h.assert(base.type === 'player' && base.hasChar, 'G.player is an entity with a character');
  h.assert(base.state === 'foot', 'player starts on foot (' + base.state + ')');

  // ---- walk ----------------------------------------------------------------------------------
  const walk = await h.evalG((G) => {
    const p = G.player;
    const a = p.pos.clone();
    G.input.simulate({ move: { x: 0, y: 1 } });
    G.debug.advance(2, { render: false });
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    const anim = p.character.state;
    G.input.simulate(null);
    G.debug.advance(0.4, { render: false });
    return { dist: Math.hypot(p.pos.x - a.x, p.pos.z - a.z), speed, anim, grounded: p.grounded, dy: p.pos.y - a.y, idle: p.character.state };
  });
  h.assert(walk.dist > 3, 'player walked forward > 3 m under simulated input (' + walk.dist.toFixed(2) + ' m)');
  h.assert(walk.speed > 2, 'player has run speed while the stick is pushed (' + walk.speed.toFixed(2) + ' m/s)');
  h.assert(walk.anim === 'run' || walk.anim === 'walk', 'run / walk animation while moving (' + walk.anim + ')');
  h.assert(walk.idle === 'idle', 'idle animation after stopping (' + walk.idle + ')');
  h.assert(walk.grounded, 'player is grounded after walking');

  // ---- jump ----------------------------------------------------------------------------------
  const jump = await h.evalG((G) => {
    const p = G.player;
    const y0 = p.pos.y;
    G.input.simulate({ buttons: { jump: true } });
    let maxY = y0;
    let left = false;
    for (let i = 0; i < 30; i++) {
      G.debug.advance(1 / 60, { render: false });
      if (i === 2) G.input.simulate(null);
      if (!p.grounded) left = true;
      if (p.pos.y > maxY) maxY = p.pos.y;
    }
    G.debug.advance(1.5, { render: false });
    return { rise: maxY - y0, left, landed: p.grounded, back: Math.abs(p.pos.y - y0) };
  });
  h.assert(jump.left && jump.rise > 0.5, 'jump leaves the ground (rise ' + jump.rise.toFixed(2) + ' m)');
  h.assert(jump.landed && jump.back < 0.2, 'player lands again after the jump');

  // ---- sprint / crouch / teleport / damage -----------------------------------------------------
  const misc = await h.evalG((G) => {
    const p = G.player;
    const out = {};
    G.input.simulate({ move: { x: 0, y: 1 }, buttons: { sprint: true } });
    G.debug.advance(1, { render: false });
    out.sprint = Math.hypot(p.velocity.x, p.velocity.z);
    G.input.simulate({ buttons: { crouch: true } });
    G.debug.advance(0.1, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.3, { render: false });
    out.crouching = p.crouching;
    G.input.simulate({ buttons: { crouch: true } });
    G.debug.advance(0.1, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.2, { render: false });
    out.standing = !p.crouching;
    p.setInvincible(false);
    p.addArmor(50);
    const hp0 = p.health;
    const dealt = G.combat.dealDamage(p, 20, { type: 'melee' });
    out.dealt = dealt;
    out.hpDrop = hp0 - p.health;
    out.armor = p.armor;
    p.heal(1000);
    out.healed = p.health === p.maxHealth;
    p.setInvincible(true);
    out.blocked = G.combat.dealDamage(p, 50, { type: 'bullet' });
    return out;
  });
  h.assert(misc.sprint > 6.5, 'sprint is faster than running (' + misc.sprint.toFixed(2) + ' m/s)');
  h.assert(misc.crouching && misc.standing, 'crouch toggles');
  h.assert(misc.dealt > 0 && misc.hpDrop > 0 && misc.hpDrop < 20 && misc.armor < 50, 'damage is split between armor and health');
  h.assert(misc.healed && misc.blocked === 0, 'heal restores health, invincibility blocks damage');

  // ---- drive a sedan ---------------------------------------------------------------------------
  const drive = await h.evalG((G) => {
    const p = G.player;
    const out = {};
    const B = G.__sliceBase;
    const yaw = B.yaw;
    // the car on the lane point (the clear corridor starts there), the player just behind it
    p.teleport(B.x - Math.sin(yaw) * 3.5, NaN, B.z - Math.cos(yaw) * 3.5, yaw);
    G.debug.advance(0.2, { render: false });
    const car = G.vehicles.spawn('sedan', { pos: { x: B.x, z: B.z }, yaw });
    G.debug.advance(1, { render: false });
    const wy = G.world && G.world.groundAt ? G.world.groundAt(car.pos.x, car.pos.z) : NaN;
    out.restY = car.pos.y - (Number.isFinite(wy) ? wy : p.pos.y);
    out.upright = !car.upsideDown;
    out.interact = (car.getInteractions(p)[0] || {}).label;
    out.entered = p.enterVehicle(car);
    out.state = p.state;
    out.ctx = G.input.context;
    out.driver = car.driver === p;
    out.camMode = G.cameraRig.mode;
    const a = car.pos.clone();
    G.input.simulate({ throttle: 1 });
    G.debug.advance(4, { render: false });
    out.speed = car.speed;
    out.moved = car.pos.distanceTo(a);
    out.playerFollows = p.pos.distanceTo(car.pos) < 0.5;
    const yaw0 = car.yaw;
    // a lane change to the right (stays inside the verified corridor)
    G.input.simulate({ throttle: 0.3, steer: 0.6 });
    G.debug.advance(1, { render: false });
    let d = car.yaw - yaw0;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    out.turn = d;
    G.input.simulate({ brake: 1 });
    G.debug.advance(3, { render: false });
    out.stopped = Math.abs(car.speed);
    // brake held at standstill → reverse
    G.debug.advance(2, { render: false });
    out.reverse = car.speed;
    G.input.simulate(null);
    G.debug.advance(2.5, { render: false });
    out.exited = p.exitVehicle();
    out.stateAfter = p.state;
    out.ctxAfter = G.input.context;
    out.driverAfter = car.driver;
    out.gap = Math.hypot(p.pos.x - car.pos.x, p.pos.z - car.pos.z);
    G.debug.advance(0.5, { render: false });
    out.groundedAfter = p.grounded;
    // rail + frozen modes
    car.setMode('rail');
    car.setRailTransform(car.pos.x + 3, car.pos.y, car.pos.z, 0.5, 10);
    G.debug.advance(0.1, { render: false });
    out.railYaw = car.yaw;
    out.railMode = car.mode;
    car.setMode('frozen');
    G.debug.advance(0.1, { render: false });
    out.frozen = car.mode === 'frozen' && car.speed === 0;
    car.setMode('physics');
    G.debug.advance(0.5, { render: false });
    // damage → explode
    const hp = car.health;
    G.combat.dealDamage(car, 50, { type: 'bullet' });
    out.damaged = car.health < hp;
    car.explode({ type: 'explosion' });
    out.wrecked = car.wrecked;
    G.debug.advance(0.5, { render: false });
    G.vehicles.despawn(car);
    out.left = G.vehicles.list.length;
    return out;
  });
  h.assert(Math.abs(drive.restY) < 0.4 && drive.upright, 'sedan rests upright on its wheels (y offset ' + drive.restY.toFixed(2) + ')');
  h.assert(drive.interact === '乗る', 'vehicles expose the 乗る interaction');
  h.assert(drive.entered && drive.state === 'vehicle' && drive.driver, 'player entered the sedan as the driver');
  h.assert(drive.ctx === 'car' && drive.camMode === 'vehicle', 'input context + camera switch to the vehicle (' + drive.ctx + ', ' + drive.camMode + ')');
  h.assert(drive.speed > 5, 'sedan reaches > 5 m/s after 4 s of throttle (' + drive.speed.toFixed(2) + ' m/s)');
  h.assert(drive.moved > 8 && drive.playerFollows, 'sedan moved (' + drive.moved.toFixed(1) + ' m) and carries the player');
  h.assert(drive.turn < -0.15, 'steering right changes the heading clockwise (' + drive.turn.toFixed(2) + ' rad)');
  h.assert(drive.stopped < 6, 'brakes slow the car down (' + drive.stopped.toFixed(2) + ' m/s)');
  h.assert(drive.reverse < -0.5, 'holding the brake at standstill reverses (' + drive.reverse.toFixed(2) + ' m/s)');
  h.assert(drive.exited && drive.stateAfter === 'foot' && drive.ctxAfter === 'foot' && !drive.driverAfter, 'player left the vehicle');
  h.assert(drive.gap > 0.9 && drive.gap < 6 && drive.groundedAfter, 'player stands next to the car after exiting (' + drive.gap.toFixed(2) + ' m)');
  h.assert(drive.railMode === 'rail' && Math.abs(drive.railYaw - 0.5) < 0.05, 'rail mode follows setRailTransform');
  h.assert(drive.frozen, 'frozen mode holds the vehicle');
  h.assert(drive.damaged && drive.wrecked && drive.left === 0, 'vehicle takes damage, explodes into a wreck and despawns');

  // ---- every vehicle definition spawns ---------------------------------------------------------
  const REQUIRED = ('compact sedan wagon kei_car kei_truck sports supercar muscle suv offroad pickup van minivan taxi police ' +
    'police_suv swat_van ambulance fire_truck bus box_truck semi garbage_truck tow_truck limo monster_truck buggy go_kart tractor ' +
    'forklift motorcycle scooter dirt_bike bicycle speedboat jetski fishing_boat yacht helicopter police_heli news_heli prop_plane ' +
    'jet seaplane tank apc hover_car ufo').split(' ');
  const ids = await h.evalG((G) => G.vehicles.ids.slice());
  for (const id of REQUIRED) h.assert(ids.includes(id), 'VEHICLE_DEFS has "' + id + '"');
  const fleet = await h.evalG((G) => {
    const p = G.player;
    const bad = [];
    const CLASSES = ['car', 'truck', 'bus', 'bike', 'bicycle', 'boat', 'heli', 'plane', 'tank', 'special'];
    let spawned = 0;
    const B = G.__sliceBase;
    p.teleport(B.x, NaN, B.z, B.yaw);
    G.debug.advance(0.2, { render: false });
    // 25 m ahead along the verified clear lane
    const sx = B.x + Math.sin(B.yaw) * 25;
    const sz = B.z + Math.cos(B.yaw) * 25;
    for (const id of G.vehicles.ids) {
      const def = G.vehicles.defs[id];
      const d = def.dims;
      const problems = [];
      if (def.id !== id || !def.name || CLASSES.indexOf(def.class) < 0) problems.push('def');
      if (!(d && d.length > 0 && d.width > 0 && d.height > 0) || !(def.mass > 0) || !(def.maxSpeed > 0)) problems.push('dims');
      if (!Array.isArray(def.seats) || def.seats.length < 1 || !(def.price >= 0)) problems.push('seats/price');
      const v = G.vehicles.spawn(id, { pos: { x: sx, z: sz }, yaw: B.yaw + 0.3 });
      const m = v.model;
      if (!m.group || !m.group.isObject3D) problems.push('group');
      if (!Array.isArray(m.wheels) || !Array.isArray(m.doors) || !Array.isArray(m.seats) || m.seats.length !== def.seats.length) problems.push('wheels/doors/seats');
      if (!Array.isArray(m.colliders) || m.colliders.length < 1) problems.push('colliders');
      if (!Array.isArray(m.exhausts) || !Array.isArray(m.headlightPos) || !m.enginePos || !m.parts || !m.parts.body) problems.push('anchors');
      for (const w of m.wheels) if (!w.pivot || !w.spin || !(w.radius > 0) || !w.pos || typeof w.front !== 'boolean' || typeof w.left !== 'boolean') problems.push('wheel');
      for (const fn of ['setLights', 'setDamage', 'setColor', 'setDirt', 'breakGlass', 'popTire', 'dispose']) if (typeof m[fn] !== 'function') problems.push(fn);
      m.setLights({ head: true, tail: true, brake: true, reverse: true, indL: true, indR: true, siren: true, interior: true });
      m.setDamage('front', 0.5);
      m.setColor(0x3366cc);
      m.setDirt(0.5);
      for (const door of m.doors) door.open = 0.5;
      v.setControls({ throttle: 1, steer: 0.3, lift: 0.5, pitch: 0.2 });
      G.debug.advance(0.5, { render: false });
      if (!Number.isFinite(v.pos.x + v.pos.y + v.pos.z) || !Number.isFinite(v.speed)) problems.push('NaN transform');
      if (v.pos.y < p.pos.y - 5) problems.push('fell through the ground');
      if (v.seatsFree() !== def.seats.length || !v.body) problems.push('runtime');
      m.setLights({ head: false, tail: false, brake: false, reverse: false, indL: false, indR: false, siren: false, interior: false });
      v.horn(true);
      v.horn(false);
      v.siren(true);
      v.siren(false);
      v.popTire(0);
      v.repair();
      G.vehicles.despawn(v);
      spawned++;
      if (problems.length) bad.push(id + ': ' + problems.join(', '));
    }
    const unknown = G.vehicles.spawn('no_such_vehicle', { pos: { x: sx, z: sz } });
    const fallback = unknown && unknown.def.id;
    G.vehicles.despawn(unknown);
    return { bad, spawned, left: G.vehicles.list.length, fallback };
  });
  h.expectProblem(/unknown vehicle id/);
  h.assert(fleet.bad.length === 0, 'every vehicle def spawns with a complete model: ' + fleet.bad.join(' | '));
  h.assert(fleet.spawned >= REQUIRED.length && fleet.left === 0, 'spawned and despawned ' + fleet.spawned + ' vehicles');
  h.assert(fleet.fallback === 'sedan', 'unknown vehicle ids fall back to a sedan');

  // ---- special vehicles: enter + drive each class controller ---------------------------------
  const classes = await h.evalG((G) => {
    const p = G.player;
    const out = {};
    for (const id of ['motorcycle', 'bicycle', 'speedboat', 'helicopter', 'prop_plane', 'tank', 'bus', 'hover_car']) {
      const B = G.__sliceBase;
      p.teleport(B.x, NaN, B.z, B.yaw);
      // ahead along the lane (the lots beside the road hold real buildings now)
      const v = G.vehicles.spawn(id, { pos: { x: p.pos.x + Math.sin(B.yaw) * 10, z: p.pos.z + Math.cos(B.yaw) * 10 }, yaw: B.yaw });
      G.debug.advance(0.5, { render: false });
      const ok = p.enterVehicle(v, 0, { instant: true });
      const ctx = G.input.context;
      const a = v.pos.clone();
      G.input.simulate({ throttle: 1, lift: 1, pitch: 0.1 });
      G.debug.advance(3, { render: false });
      G.input.simulate(null);
      out[id] = { ok, ctx, moved: v.pos.distanceTo(a), finite: Number.isFinite(v.pos.x + v.pos.y + v.pos.z), anim: p.character.state };
      p.exitVehicle({ instant: true });
      G.vehicles.despawn(v);
      G.debug.advance(0.2, { render: false });
    }
    out.state = p.state;
    return out;
  });
  for (const id of ['motorcycle', 'bicycle', 'speedboat', 'helicopter', 'prop_plane', 'tank', 'bus', 'hover_car']) {
    const c = classes[id];
    h.assert(c.ok && c.finite, id + ': player can enter and the controller stays finite');
    h.assert(c.moved > 1, id + ': moves under throttle / lift input (' + c.moved.toFixed(2) + ' m)');
  }
  h.assert(classes.motorcycle.ctx === 'bike' && classes.helicopter.ctx === 'heli' && classes.prop_plane.ctx === 'plane' && classes.speedboat.ctx === 'boat' && classes.tank.ctx === 'tank', 'vehicle classes select their input context');
  h.assert(classes.motorcycle.anim === 'ride' && classes.bus.anim === 'drive', 'riders use the ride pose, drivers the drive pose');
  h.assert(classes.state === 'foot', 'player is back on foot');

  // ---- characters: every state, bones, attach, outfits -----------------------------------------
  const STATES = ('idle walk run sprint crouch crouchWalk jump fall land climb vault swim swimIdle dive sit drive ride punch kick aim1h ' +
    'aim2h shoot reload throw carry push hit stagger die lie getUp handsUp cower flee talk phone smoke lean cheer wave point dance1 ' +
    'dance2 dance3 parachute glide skydive jetpack grapple').split(' ');
  const chars = await h.evalG((G, STATES) => {
    const out = { bad: [], presets: 0 };
    const C = G.characters;
    const ch = C.create({ seed: 5, preset: 'police' });
    G.scene.add(ch.group);
    ch.group.position.copy(G.player.pos).x -= 3;
    for (const s of STATES) {
      ch.setState(s, { fade: 0.1 });
      if (ch.state !== s) out.bad.push('state ' + s + ' → ' + ch.state);
      ch.setParams({ speed: 3, turn: 0.2, lean: 0.1, aimPitch: 0.1, aimYaw: 0.1 });
      for (let i = 0; i < 6; i++) ch.update(1 / 30);
    }
    ch.setState('definitely_not_a_state');
    if (ch.state !== 'idle') out.bad.push('unknown state must fall back to idle');
    let done = 0;
    for (const s of ['punch', 'kick', 'throw', 'reload', 'wave', 'hit', 'land', 'getUp', 'nonsense']) {
      ch.playOneShot(s, { onDone: () => done++ });
      for (let i = 0; i < 90; i++) ch.update(1 / 30);
    }
    out.oneShots = done;
    for (const b of ['head', 'chest', 'hips', 'handR', 'handL', 'footR', 'footL', 'spine']) {
      const bone = ch.bone(b);
      if (!bone || !bone.isObject3D) out.bad.push('bone ' + b);
    }
    const prop = new G.renderer.THREE.Object3D();
    ch.attach(prop, 'handR');
    out.attached = prop.parent === ch.bone('handR');
    ch.detach(prop);
    out.detached = prop.parent === null;
    ch.setOutfit({ top: 0xff0000, bottom: 0x222222, shoes: 0xffffff, hat: 'cap' });
    ch.setAppearance({ skin: 0xc68642, hair: { style: 'short', color: 0x111111 } });
    const ap = ch.getAppearance();
    out.appearance = !!ap && typeof ap === 'object';
    ch.setLOD(1);
    ch.setLOD(0);
    ch.setVisible(false);
    ch.setVisible(true);
    out.dims = ch.height > 1 && ch.height < 2.3 && ch.radius > 0.1;
    G.debug.render();
    ch.group.parent.remove(ch.group);
    ch.dispose();
    for (const name of Object.keys(C.presets)) {
      const c2 = C.create({ preset: name, seed: 3 });
      c2.update(0.1);
      c2.dispose();
      out.presets++;
    }
    const lod1 = C.create({ seed: 9, lod: 1, gender: 'f' });
    lod1.update(0.1);
    lod1.dispose();
    return out;
  }, STATES);
  h.assert(chars.bad.length === 0, 'character accepts every state / bone: ' + chars.bad.join(' | '));
  h.assert(chars.oneShots >= 8, 'playOneShot calls onDone (' + chars.oneShots + ')');
  h.assert(chars.attached && chars.detached && chars.appearance && chars.dims, 'attach / detach / appearance / dimensions');
  h.assert(chars.presets >= 5, 'CHARACTER_PRESETS has a handful of entries (' + chars.presets + ')');

  await h.evalG((G) => {
    G.vehicles.clear();
    G.player.setInvincible(false);
    G.player.heal(1000);
  });
};
