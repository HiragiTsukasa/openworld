// Player module scenario (ARCHITECTURE §12 / §14): locomotion on a test floor built in the sky
// (walk / run / sprint, variable jump, crouch under a ceiling, step, slope, vault, mantle, pushing,
// fall damage, ragdoll + get-up, custom states, scale), swimming / diving / climbing out, vehicles
// (enter with the get-in animation, drive, exit, bail out, passenger, carjack, riding on a moving
// bus, getting hit), death → hospital, arrest → police station, terrain fail-safe, carry / charge
// throw, interaction prompt / hold / tap / sit, parachute, camera rig modes.

export const timeout = 420;

export default async (page, h) => {
  // ---- test rig: a floor 260 m above the spawn ---------------------------------------------------
  await h.evalG((G) => {
    // reproducible gameplay randomness (ragdoll spin, NPC choices) for the whole scenario
    G.debug.seedRandom(61);
    const P = G.physics;
    const R = P.RAPIER;
    const THREE = G.renderer.THREE;
    const sp = G.world.spawnPoint;
    const X0 = Math.round(sp.x);
    const Z0 = Math.round(sp.z);
    const Y = Math.ceil(G.world.heightAt(X0, Z0) + 260);
    const made = [];
    const mat = G.materials.get('concrete');
    const matB = G.materials.get('wood');
    const pt = {
      X0,
      Z0,
      Y,
      made,
      /** fixed (or dynamic: opts.mass) box, centre (x, y, z) relative to the rig, half extents */
      box(x, y, z, hx, hy, hz, opts) {
        const o = opts || {};
        const rot = o.rotX || o.rotZ ? new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotX || 0, 0, o.rotZ || 0)) : null;
        const ent = o.entity || null;
        const body = P.addBody({ type: o.mass ? 'dynamic' : 'fixed', pos: { x: X0 + x, y: Y + y, z: Z0 + z }, rot, colliders: [R.ColliderDesc.cuboid(hx, hy, hz)], mass: o.mass, entity: ent });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), o.mass ? matB : mat);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.position.set(X0 + x, Y + y, Z0 + z);
        if (rot) mesh.quaternion.copy(rot);
        G.scene.add(mesh);
        if (o.mass) P.bind(body, mesh);
        const rec = { body, mesh, ent };
        made.push(rec);
        return rec;
      },
      drop(rec) {
        const i = made.indexOf(rec);
        if (i >= 0) made.splice(i, 1);
        if (rec.ent) G.entities.remove(rec.ent);
        P.unbind(rec.body);
        P.remove(rec.body);
        G.scene.remove(rec.mesh);
        rec.mesh.geometry.dispose();
      },
      clear() {
        while (made.length) pt.drop(made[made.length - 1]);
      },
      /** stand at rig (x, z) facing +z (yaw 0); camera behind */
      put(x, z, yaw = 0, y = 0) {
        const p = G.player;
        if (p.state !== 'foot') p.setState('foot');
        p.teleport(X0 + x, Y + y + 0.02, Z0 + z, yaw);
        G.cameraRig.yaw = yaw;
        G.cameraRig.pitch = 0.2;
        G.input.simulate(null);
        G.debug.advance(0.25, { render: false });
      },
      /** hold input for `sec`, recording max / min of a few values */
      run(input, sec, track) {
        G.input.simulate(input);
        const n = Math.round(sec * 60);
        const rec = { maxY: -Infinity, minY: Infinity, maxSpeed: 0, states: {} };
        for (let i = 0; i < n; i++) {
          G.debug.advance(1 / 60, { render: false });
          const p = G.player;
          rec.maxY = Math.max(rec.maxY, p.pos.y - Y);
          rec.minY = Math.min(rec.minY, p.pos.y - Y);
          rec.maxSpeed = Math.max(rec.maxSpeed, Math.hypot(p.velocity.x, p.velocity.z));
          rec.states[p.state] = (rec.states[p.state] || 0) + 1;
          if (track) track(i);
        }
        G.input.simulate(null);
        return rec;
      },
    };
    G.__pt = pt;
    // the floor: 90 x 90 m
    pt.box(0, -0.5, 0, 45, 0.5, 45);
    G.debug.advance(0.1, { render: false });
  });

  // ---- locomotion ----------------------------------------------------------------------------------
  const foot = await h.evalG((G) => {
    const pt = G.__pt;
    const p = G.player;
    const out = {};
    pt.put(0, -30);
    out.grounded = p.grounded && Math.abs(p.pos.y - pt.Y) < 0.08;
    out.state = p.state;
    // analog walk / run / sprint
    out.walk = pt.run({ move: { x: 0, y: 0.32 } }, 1.5).maxSpeed;
    pt.put(0, -30);
    const z0 = p.pos.z;
    out.run = pt.run({ move: { x: 0, y: 1 } }, 1.5).maxSpeed;
    out.runDir = p.pos.z - z0; // camera-relative: forward = +z
    pt.put(-20, -40);
    const st0 = p.stamina;
    out.sprint = pt.run({ move: { x: 0, y: 1 }, buttons: { sprint: true } }, 2).maxSpeed;
    out.staminaUsed = st0 - p.stamina;
    // turning: stick right → moves along +x... (camera yaw 0: right = -x)
    pt.put(0, -30);
    const x0 = p.pos.x;
    pt.run({ move: { x: 1, y: 0 } }, 1);
    out.strafeX = p.pos.x - x0;
    out.turnedYaw = p.yaw;
    // variable jump: tap vs hold
    pt.put(0, -30);
    G.input.simulate({ buttons: { jump: true } });
    G.debug.advance(1 / 60, { render: false });
    out.tapJump = pt.run({}, 1.4).maxY;
    out.landed = p.grounded;
    pt.put(0, -30);
    out.holdJump = pt.run({ buttons: { jump: true } }, 1.4).maxY;
    // crouch + ceiling check
    pt.put(10, -30);
    G.input.simulate({ buttons: { crouch: true } });
    G.debug.advance(2 / 60, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.1, { render: false });
    out.crouched = p.crouching;
    const slab = pt.box(10, 1.4, -30, 2, 0.1, 2);
    G.debug.advance(0.1, { render: false });
    G.input.simulate({ buttons: { crouch: true } });
    G.debug.advance(2 / 60, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.1, { render: false });
    out.stayCrouched = p.crouching;
    pt.drop(slab);
    G.debug.advance(0.05, { render: false });
    G.input.simulate({ buttons: { crouch: true } });
    G.debug.advance(2 / 60, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.1, { render: false });
    out.stoodUp = !p.crouching;
    // step 0.3 m
    const step = pt.box(-10, 0.15, -26, 2, 0.15, 1.5);
    pt.put(-10, -30);
    const rs = pt.run({ move: { x: 0, y: 1 } }, 0.85);
    out.step = p.pos.y - pt.Y;
    out.stepClimb = !!rs.states.climb;
    pt.drop(step);
    // 22° ramp
    const ramp = pt.box(-25, 0, -18, 2, 0.2, 8, { rotX: -0.38 });
    pt.put(-25, -26);
    pt.run({ move: { x: 0, y: 1 } }, 2.5);
    out.ramp = p.pos.y - pt.Y;
    pt.drop(ramp);
    return out;
  });
  h.log('foot: ' + JSON.stringify(foot));
  h.assert(foot.grounded && foot.state === 'foot', 'player stands on the test floor');
  h.assert(foot.walk > 1 && foot.walk < 3.4, 'light stick → walk (' + foot.walk.toFixed(2) + ' m/s)');
  h.assert(foot.run > 4.5 && foot.run < 6.6 && foot.runDir > 3, 'full stick → run forward (' + foot.run.toFixed(2) + ' m/s)');
  h.assert(foot.sprint > 7.2 && foot.staminaUsed > 0.05, 'sprint is faster and uses stamina (' + foot.sprint.toFixed(2) + ' m/s, ' + foot.staminaUsed.toFixed(2) + ')');
  h.assert(Math.abs(foot.strafeX) > 2, 'sideways stick turns and moves the player (' + foot.strafeX.toFixed(2) + ')');
  h.assert(foot.tapJump > 0.45 && foot.holdJump > foot.tapJump + 0.25 && foot.landed, 'variable-height jump (tap ' + foot.tapJump.toFixed(2) + ' m, hold ' + foot.holdJump.toFixed(2) + ' m)');
  h.assert(foot.crouched && foot.stayCrouched && foot.stoodUp, 'crouch toggles; a low ceiling keeps the player crouched');
  h.assert(foot.step > 0.25 && foot.step < 0.4 && !foot.stepClimb, 'walks up a 0.3 m step (' + foot.step.toFixed(2) + ')');
  h.assert(foot.ramp > 1.5, 'walks up a 22° ramp (' + foot.ramp.toFixed(2) + ' m)');

  // ---- vault / mantle / push / fall damage / ragdoll ----------------------------------------------------
  const parkour = await h.evalG((G) => {
    const pt = G.__pt;
    const p = G.player;
    const out = {};
    // 1 m railing-like block: auto vault while running
    const low = pt.box(15, 0.5, -24, 3, 0.5, 0.25);
    pt.put(15, -30);
    const rv = pt.run({ move: { x: 0, y: 1 } }, 2.5);
    out.vaultClimb = !!rv.states.climb;
    out.vaultZ = p.pos.z - pt.Z0;
    out.vaultState = p.state;
    pt.drop(low);
    // 2.1 m wall: jump → mantle onto it
    const wall = pt.box(25, 1.05, -22, 3, 1.05, 3);
    pt.put(25, -28);
    pt.run({ move: { x: 0, y: 1 } }, 0.5);
    const rm = pt.run({ move: { x: 0, y: 1 }, buttons: { jump: true } }, 1.1);
    pt.run({}, 1);
    out.mantleClimb = !!rm.states.climb;
    out.mantleY = p.pos.y - pt.Y;
    out.mantleState = p.state;
    pt.drop(wall);
    // push a heavy crate
    const crate = pt.box(-15, 0.5, -24, 0.5, 0.5, 0.5, { mass: 60 });
    G.debug.advance(0.3, { render: false });
    const c0 = crate.body.translation();
    const cz0 = c0.z;
    pt.put(-15, -27);
    pt.run({ move: { x: 0, y: 1 } }, 2.5);
    out.pushed = crate.body.translation().z - cz0;
    pt.drop(crate);
    // fall damage: hover 2.2 s at 13 m (custom state), then drop
    let hoverTicks = 0;
    p.registerState('smokeHover', {
      canInterrupt: true,
      enter() {
        hoverTicks = 0;
      },
      fixedUpdate(dt, pl) {
        hoverTicks++;
        pl.motion.vx = pl.motion.vy = pl.motion.vz = 0;
        pl.move(0, 0, 0, dt);
      },
    });
    pt.put(0, 10);
    p.health = 100;
    p.armor = 0;
    p.teleport(pt.X0, pt.Y + 13, pt.Z0 + 10, 0);
    out.hover = p.setState('smokeHover');
    G.debug.advance(2.2, { render: false });
    out.hoverTicks = hoverTicks;
    out.hoverY = p.pos.y - pt.Y;
    p.setState('foot');
    const fall = pt.run({}, 2);
    out.fallHealth = p.health;
    out.fallStates = Object.keys(fall.states).join(',');
    out.fallAlive = p.alive;
    // no fall damage ability
    p.health = 100;
    p.setAbility('noFallDamage', true);
    p.teleport(pt.X0, pt.Y + 13, pt.Z0 + 10, 0);
    p.setState('smokeHover');
    G.debug.advance(2.2, { render: false });
    p.setState('foot');
    pt.run({}, 2);
    out.noFallHealth = p.health;
    p.setAbility('noFallDamage', false);
    // ragdoll + recovery
    pt.put(0, 0);
    out.ragdoll = p.ragdoll({ impulse: { x: 4, y: 3, z: 0 }, duration: 1 });
    G.debug.advance(0.2, { render: false });
    out.ragState = p.state;
    let back = -1;
    for (let i = 0; i < 12; i++) {
      G.debug.advance(0.5, { render: false });
      if (p.state === 'foot' && back < 0) back = (i + 1) * 0.5;
    }
    out.recovered = back;
    out.afterRag = { state: p.state, grounded: p.grounded, dy: p.pos.y - pt.Y, collider: p.body.collider(0).isEnabled() };
    // custom state blocks interrupts when asked to
    p.registerState('smokeLocked', { canInterrupt: false, fixedUpdate(dt, pl) {
      pl.move(0, -0.1, 0, dt);
    } });
    p.setState('smokeLocked');
    out.lockedRagdoll = p.ragdoll({ impulse: { x: 1, y: 1, z: 0 } });
    out.unknownState = p.setState('noSuchState');
    p.setState('foot');
    // giant mode
    p.setScale(2.5);
    G.debug.advance(0.3, { render: false });
    out.giant = { h: p.height, grounded: p.grounded, dy: p.pos.y - pt.Y, charScale: p.character.group.scale.x };
    const gj = pt.run({ buttons: { jump: true } }, 1.5);
    out.giantJump = gj.maxY;
    p.setScale(1);
    G.debug.advance(0.3, { render: false });
    out.normal = { h: p.height, grounded: p.grounded };
    // super jump
    p.setAbility('superJump', true);
    pt.put(0, 0);
    out.superJump = pt.run({ buttons: { jump: true } }, 2.5).maxY;
    p.setAbility('superJump', false);
    pt.run({}, 2);
    out.superLand = { state: p.state, health: p.health };
    return out;
  });
  h.log('parkour: ' + JSON.stringify(parkour));
  h.assert(parkour.vaultClimb && parkour.vaultZ > -23 && parkour.vaultState === 'foot', 'running into a 1 m block vaults over it (z ' + parkour.vaultZ.toFixed(2) + ')');
  h.assert(parkour.mantleClimb && parkour.mantleY > 1.95 && parkour.mantleState === 'foot', 'jumping at a 2.1 m wall mantles onto it (y ' + parkour.mantleY.toFixed(2) + ')');
  h.assert(parkour.pushed > 0.5, 'walking into a 60 kg crate pushes it (' + parkour.pushed.toFixed(2) + ' m)');
  h.assert(parkour.hover && parkour.hoverTicks > 100 && parkour.hoverY > 12, 'registerState: custom state runs (' + parkour.hoverTicks + ' ticks)');
  h.assert(parkour.fallHealth < 95 && parkour.fallAlive, 'a 13 m fall hurts (health ' + parkour.fallHealth.toFixed(1) + ', ' + parkour.fallStates + ')');
  h.assert(parkour.noFallHealth === 100, 'noFallDamage ability');
  h.assert(parkour.ragdoll && parkour.ragState === 'ragdoll' && parkour.recovered > 0 && parkour.afterRag.grounded && parkour.afterRag.collider, 'ragdoll → gets up (' + parkour.recovered + ' s) ' + JSON.stringify(parkour.afterRag));
  h.assert(parkour.lockedRagdoll === false && parkour.unknownState === false, 'canInterrupt:false blocks knock-downs; unknown states are refused');
  h.assert(parkour.giant.h > 4 && parkour.giant.grounded && Math.abs(parkour.giant.dy) < 0.1 && parkour.giant.charScale === 2.5 && parkour.giantJump > 2, 'setScale(2.5): bigger capsule + character, stands on the floor ' + JSON.stringify(parkour.giant));
  h.assert(parkour.normal.h < 2 && parkour.normal.grounded, 'setScale(1) restores the capsule');
  h.assert(parkour.superJump > 6 && parkour.superLand.state === 'foot' && parkour.superLand.health === 100, 'superJump: high and no landing damage (' + parkour.superJump.toFixed(1) + ' m)');

  // ---- interaction: prompt / hold / tap / list / sit / pickup / marker / carry + charge throw ---------------
  const inter = await h.evalG((G) => {
    const pt = G.__pt;
    const p = G.player;
    const I = G.interaction;
    const THREE = G.renderer.THREE;
    const out = {};
    const tmp = [];
    const ent = (o) => {
      const e = Object.assign({ type: 'prop', alive: true, radius: 0.3, pos: new THREE.Vector3() }, o);
      G.entities.add(e);
      tmp.push(e);
      return e;
    };
    pt.put(30, 20);
    const front = (d) => new THREE.Vector3(p.pos.x + Math.sin(p.yaw) * d, p.pos.y, p.pos.z + Math.cos(p.yaw) * d);
    let a = 0;
    let b = 0;
    const itA = { id: 'testA', label: 'テストA', icon: 'interact', priority: 2, action: () => a++ };
    const e1 = ent({ pos: front(1.2), getInteractions: () => [itA] });
    I.refresh();
    out.prompt = I.current && I.current.label;
    out.target = I.target === e1;
    G.input.simulate({ buttons: { interact: true } });
    G.debug.advance(2 / 60, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.1, { render: false });
    out.pressed = a;
    // hold to confirm
    const itH = { id: 'testHold', label: '長押しテスト', priority: 3, hold: 0.6, action: () => b++ };
    e1.getInteractions = () => [itH];
    I.refresh();
    G.input.simulate({ buttons: { interact: true } });
    G.debug.advance(0.3, { render: true });
    out.holdMid = I.holdProgress;
    out.holdEarly = b;
    G.debug.advance(0.45, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.1, { render: false });
    out.holdDone = b;
    // tap: one interaction runs, several open a list
    e1.getInteractions = () => [itA];
    a = 0;
    I._onTap({ entity: e1, point: e1.pos });
    out.tapRun = a;
    e1.getInteractions = () => [itA, { id: 'testB', label: 'テストB', action: () => b++ }];
    I._onTap({ entity: e1, point: e1.pos });
    out.tapMenu = !!G.ui.panelOpen;
    if (G.ui.panelOpen) G.ui.closePanel();
    G.entities.remove(e1);
    // lock-on by tap while aiming
    const npc = G.npcs.spawn({ pos: front(8), yaw: Math.PI });
    G.input.simulate({ buttons: { aim: true } });
    G.debug.advance(0.3, { render: true });
    out.aiming = p.aiming;
    out.camAim = G.cameraRig.mode;
    I._onTap({ entity: npc, point: npc.pos });
    out.locked = p.aimTarget === npc;
    G.input.simulate(null);
    G.debug.advance(0.3, { render: false });
    out.camAfter = G.cameraRig.mode;
    p.setLockTarget(null);
    G.npcs.despawn(npc);
    // sit on a bench-like entity
    pt.put(30, 20);
    const bench = ent({ pos: front(0.9), sittable: true });
    I.refresh();
    out.sitPrompt = I.current && I.current.id;
    I.trigger();
    G.debug.advance(0.6, { render: false });
    out.sitState = p.state;
    out.sitLabel = G.input.actionLabel ? null : undefined;
    pt.run({ move: { x: 0, y: 1 } }, 0.3);
    out.stood = p.state;
    G.entities.remove(bench);
    // pickups are collected by walking over them; markers report enter / exit
    pt.put(30, 20);
    let got = 0;
    let mIn = 0;
    let mOut = 0;
    const pick = ent({
      type: 'pickup',
      pos: front(1.5),
      collect() {
        got++;
        this.alive = false;
        G.entities.remove(this);
        return true;
      },
    });
    const marker = ent({ type: 'marker', pos: front(4), triggerRadius: 1.2, onEnter: () => mIn++, onExit: () => mOut++ });
    pt.run({ move: { x: 0, y: 0.6 } }, 3.6);
    out.pickup = got;
    out.marker = [mIn, mOut];
    void pick;
    G.entities.remove(marker);
    // carry + charge throw (light box), heavy crates are pushed instead
    pt.put(30, 20);
    const boxEnt = { type: 'prop', name: '箱', alive: true, radius: 0.3, carryable: true, pos: new THREE.Vector3() };
    const fp = front(1.1);
    const box = pt.box(fp.x - pt.X0, 0.25, fp.z - pt.Z0, 0.22, 0.22, 0.22, { mass: 6, entity: boxEnt });
    boxEnt.pos = box.mesh.position;
    G.entities.add(boxEnt);
    const heavyEnt = { type: 'prop', alive: true, radius: 0.5, carryable: true, mass: 90, pos: new THREE.Vector3(p.pos.x - 5, p.pos.y, p.pos.z) };
    out.heavy = (G.interaction.list(heavyEnt)[0] || {}).id;
    G.debug.advance(0.4, { render: false });
    I.refresh();
    out.carryPrompt = I.current && I.current.label;
    G.input.simulate({ buttons: { interact: true } });
    G.debug.advance(2 / 60, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.5, { render: false });
    out.carrying = p.carrying === boxEnt;
    out.boxHeld = box.mesh.position.y - p.pos.y;
    G.input.simulate({ buttons: { attack: true } });
    G.debug.advance(0.7, { render: true });
    out.charge = I.charge;
    const before = box.mesh.position.clone();
    G.input.simulate(null);
    G.debug.advance(1.2, { render: false });
    out.thrown = p.carrying === null;
    out.flew = Math.hypot(box.mesh.position.x - before.x, box.mesh.position.z - before.z);
    pt.drop(box);
    for (const e of tmp) G.entities.remove(e);
    // emote → stimulus
    let stim = null;
    const off = G.events.on('stimulus', (s) => {
      if (s.source === p) stim = s.kind;
    });
    pt.put(30, 20);
    out.emote = p.emote('dance1');
    off();
    out.stim = stim;
    G.debug.advance(0.5, { render: false });
    out.emoteAnim = p.character.state;
    pt.run({ move: { x: 0, y: 1 } }, 0.4);
    out.emoteCancel = p.character.state;
    return out;
  });
  h.log('interaction: ' + JSON.stringify(inter));
  h.assert(inter.prompt === 'テストA' && inter.target && inter.pressed === 1, 'interaction prompt + interact button (' + inter.prompt + ', ' + inter.pressed + ')');
  h.assert(inter.holdEarly === 0 && inter.holdMid > 0.3 && inter.holdMid < 0.8 && inter.holdDone === 1, 'hold-to-confirm (' + inter.holdMid + ')');
  h.assert(inter.tapRun === 1 && inter.tapMenu, 'tap runs a single interaction, opens a list for several');
  h.assert(inter.aiming && inter.camAim === 'aim' && inter.locked && inter.camAfter === 'follow', 'aim camera + lock-on by tap (' + inter.camAim + ')');
  h.assert(inter.sitPrompt === 'sit' && inter.sitState === 'sit' && inter.stood === 'foot', 'sit on a sittable entity, stand up by moving (' + inter.sitState + ')');
  h.assert(inter.pickup === 1 && inter.marker[0] === 1 && inter.marker[1] === 1, 'pickups auto-collect, markers get enter / exit ' + JSON.stringify(inter.marker));
  h.assert(inter.heavy === 'push' && inter.carryPrompt === '持つ' && inter.carrying && inter.boxHeld > 0.8, 'carry a light box (heavy ones are pushed)');
  h.assert(inter.charge > 0.5 && inter.thrown && inter.flew > 4, 'charge-throw (' + inter.charge.toFixed(2) + ', ' + inter.flew.toFixed(1) + ' m)');
  h.assert(inter.emote && inter.stim === 'dance' && inter.emoteAnim === 'dance1' && inter.emoteCancel !== 'dance1', 'emote: animation + stimulus, cancelled by moving');

  // ---- parachute + fail-safe ------------------------------------------------------------------------------
  const chute = await h.evalG((G) => {
    const pt = G.__pt;
    const p = G.player;
    const out = {};
    G.inventory.give('parachute', 1);
    p.teleport(pt.X0 + 10, pt.Y + 140, pt.Z0 + 10, 0);
    const states = {};
    for (let i = 0; i < 40 * 4; i++) {
      G.debug.advance(0.25, { render: false });
      states[p.state] = (states[p.state] || 0) + 1;
      if (p.state === 'parachute' && !out.openY) out.openY = p.pos.y - pt.Y;
      if (p.state === 'foot' && p.grounded && states.parachute) break;
    }
    out.states = states;
    out.landed = p.state === 'foot' && p.grounded;
    out.health = p.health;
    out.used = !G.inventory.has('parachute');
    // terrain fail-safe: feet pushed 6 m into the ground come back up
    const sp = G.world.spawnPoint;
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.5, { render: false });
    const gy = G.world.heightAt(p.pos.x, p.pos.z);
    p.pos.y = gy - 6;
    const t = p.body.translation();
    p.body.setTranslation({ x: t.x, y: gy - 6 + 0.9, z: t.z }, true);
    G.debug.advance(0.3, { render: false });
    out.rescued = p.pos.y - G.world.heightAt(p.pos.x, p.pos.z);
    return out;
  });
  h.log('parachute: ' + JSON.stringify(chute));
  h.assert(chute.states.parachute > 4 && chute.openY > 10 && chute.landed && chute.used, 'parachute opens by itself, lands safely ' + JSON.stringify(chute.states));
  h.assert(chute.rescued > -1.3, 'fail-safe: never stays under the terrain (' + chute.rescued.toFixed(2) + ')');
  await h.evalG((G) => G.__pt.clear());

  // ---- swimming / diving / climbing out ---------------------------------------------------------------------
  const swim = await h.evalG((G) => {
    const w = G.world;
    const p = G.player;
    const P = G.physics;
    const R = P.RAPIER;
    const out = {};
    let x = NaN;
    for (let r = 2000; r < 6000; r += 20) {
      if (w.isWater(-r, 0) && w.waterLevelAt(-r, 0) - w.heightAt(-r, 0) > 6) {
        x = -r;
        break;
      }
    }
    out.x = x;
    if (!Number.isFinite(x)) return out;
    let splash = 0;
    const off = G.events.on('player:state', (e) => {
      if (e.state === 'swim') splash++;
    });
    p.teleport(x, NaN, 0, -Math.PI / 2);
    G.debug.settle();
    G.debug.advance(1, { render: false });
    const wl = w.waterLevelAt(p.pos.x, p.pos.z);
    out.state = p.state;
    out.depth = wl - p.pos.y;
    // the swimmer is visible: bones vs the rendered surface (waves included)
    const bv = new G.renderer.THREE.Vector3();
    const above = (bone) => {
      const ch = p.character;
      const b = ch && ch.bone(bone);
      if (!b) return NaN;
      ch.group.updateMatrixWorld(true);
      const lv = G.water && G.water.levelAt ? G.water.levelAt(p.pos.x, p.pos.z) : NaN;
      const surf = Number.isFinite(lv) && Math.abs(lv - wl) < 3 ? lv : wl;
      return +(b.getWorldPosition(bv).y - surf).toFixed(2);
    };
    out.idleHead = above('head');
    out.idleShoulder = Math.min(above('upperArmL'), above('upperArmR'));
    G.cameraRig.yaw = p.yaw;
    G.cameraRig.pitch = 0.2;
    const x0 = p.pos.x;
    G.input.simulate({ move: { x: 0, y: 1 } });
    let chestMin = 9;
    let handMax = -9;
    for (let i = 0; i < 12; i++) {
      G.debug.advance(1 / 6, { render: false });
      if (i < 4) continue;
      chestMin = Math.min(chestMin, above('chest'));
      handMax = Math.max(handMax, above('handL'), above('handR'));
    }
    out.crawl = { chestMin, handMax, anim: G.debug.playerState().anim };
    out.swam = Math.abs(p.pos.x - x0);
    // dive with crouch held
    G.input.simulate({ move: { x: 0, y: 0.3 }, buttons: { crouch: true } });
    G.debug.advance(2.5, { render: false });
    out.diveDepth = wl - p.pos.y;
    out.diveHead = above('head');
    out.oxygen = p.oxygen;
    G.input.simulate(null);
    G.debug.advance(6, { render: false });
    out.surfaced = wl - p.pos.y;
    out.oxygenBack = p.oxygen;
    // climb out onto a jetty: top 0.6 m above the water, just ahead
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const cx = p.pos.x + fx * 4.5;
    const cz = p.pos.z + fz * 4.5;
    const jetty = P.addBody({ type: 'fixed', pos: { x: cx, y: wl + 0.6 - 3, z: cz }, rot: { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) }, colliders: [R.ColliderDesc.cuboid(3, 3, 3)] });
    G.debug.advance(0.1, { render: false });
    G.input.simulate({ move: { x: 0, y: 1 } });
    const seen = {};
    for (let i = 0; i < 4 * 30; i++) {
      G.debug.advance(1 / 30, { render: false });
      seen[p.state] = 1;
      if (p.state === 'foot' && p.grounded && seen.climb) break;
    }
    G.input.simulate(null);
    out.climbOut = { seen: Object.keys(seen).join(','), state: p.state, height: p.pos.y - wl };
    P.remove(jetty);
    // drowning: no oxygen under water hurts
    p.teleport(x, NaN, 0, 0);
    G.debug.advance(0.5, { render: false });
    G.input.simulate({ buttons: { crouch: true } });
    G.debug.advance(1.2, { render: false });
    p.oxygen = 0.02;
    const hp = p.health;
    G.debug.advance(2, { render: false });
    G.input.simulate(null);
    out.drown = hp - p.health;
    off();
    out.splash = splash;
    p.health = p.maxHealth;
    const sp = G.world.spawnPoint;
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.5, { render: false });
    return out;
  });
  h.log('swim: ' + JSON.stringify(swim));
  h.assert(swim.state === 'swim' && swim.depth > 0.9 && swim.depth < 1.8, 'deep water → swimming at the surface (' + swim.depth + ')');
  h.assert(swim.swam > 3, 'swims forward (' + swim.swam + ' m)');
  h.assert(swim.idleHead > 0.05 && swim.idleShoulder > -0.15, 'treading water: head and shoulders out (head ' + swim.idleHead + ' m, shoulders ' + swim.idleShoulder + ' m)');
  h.assert(swim.crawl.anim === 'swim' && swim.crawl.chestMin > -0.25 && swim.crawl.handMax > 0.15, 'crawl: back at the surface, arm recovers over the water ' + JSON.stringify(swim.crawl));
  h.assert(swim.diveHead < -1, 'diving stays under water (head ' + swim.diveHead + ' m)');
  h.assert(swim.diveDepth > 2 && swim.oxygen < 1 && swim.surfaced < 1.8 && swim.oxygenBack > swim.oxygen, 'dives with crouch (oxygen ' + swim.oxygen + '), surfaces again');
  h.assert(swim.climbOut.state === 'foot' && swim.climbOut.height > 0.5 && /climb/.test(swim.climbOut.seen), 'climbs out of the water onto a jetty ' + JSON.stringify(swim.climbOut));
  h.assert(swim.drown > 3, 'drowning hurts (' + swim.drown + ')');

  // ---- kerb edges: standing on a road / sidewalk / grass lip never leaves the player falling ---------------
  const kerb = await h.evalG((G) => {
    const W = G.world;
    const p = G.player;
    const sp = W.spawnPoint;
    // two lips from the release QA + lips found from groundAt steps around the spawn
    const pts = [[1206, 1274.7, 0], [635, 1433, 0]].filter((q) => Number.isFinite(W.groundAt(q[0], q[1])));
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const found = [];
    for (let i = 0; i < 4000 && found.length < 10; i++) {
      const a = i * 2.39996;
      const rad = 6 + i * 0.05;
      const x = sp.x + Math.cos(a) * rad;
      const z = sp.z + Math.sin(a) * rad;
      for (const [dx, dz] of dirs) {
        const d = W.groundAt(x + dx * 0.12, z + dz * 0.12) - W.groundAt(x, z);
        if (d > 0.08 && d < 0.25 && !found.some((q) => Math.hypot(q[0] - x, q[1] - z) < 25)) {
          // low side, the capsule overlapping the lip
          found.push([x - dx * 0.12, z - dz * 0.12, d]);
          break;
        }
      }
    }
    const out = { found: found.length, bad: [] };
    for (const [x, z, d] of pts.concat(found)) {
      p.teleport(x, NaN, z, 0);
      G.debug.settle(8000);
      const hp0 = p.health;
      let maxVy = 0;
      let air = '';
      for (let i = 0; i < 18; i++) {
        G.debug.advance(1 / 6, { render: false });
        const s = G.debug.playerState();
        maxVy = Math.max(maxVy, Math.abs(s.vy));
        if (s.anim === 'fall' || s.anim === 'skydive') air = s.anim;
      }
      const grounded = p.grounded;
      // walk across the lip
      G.input.simulate({ move: { x: 0, y: 1 } });
      G.debug.advance(0.5, { render: false });
      G.input.simulate(null);
      G.debug.advance(0.3, { render: false });
      if (!grounded || maxVy > 1 || air || p.health < hp0 || p.state !== 'foot') out.bad.push({ x: +x.toFixed(2), z: +z.toFixed(2), d: +d.toFixed(3), grounded, maxVy: +maxVy.toFixed(1), air, hp: +p.health.toFixed(1), state: p.state });
      if (p.state !== 'foot') p.setState('foot');
      p.health = p.maxHealth;
    }
    out.n = pts.length + found.length;
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.5, { render: false });
    return out;
  });
  h.log('kerb: ' + JSON.stringify(kerb));
  h.assert(kerb.n >= 10 && kerb.bad.length === 0, 'kerb edges: standing 3 s on ' + kerb.n + ' road / sidewalk / grass lips stays grounded, no fall, no damage ' + JSON.stringify(kerb.bad));

  // ---- vehicles: enter / drive / exit / bail / passenger / carjack / ride on a bus / get hit --------------------
  const veh = await h.evalG((G) => {
    const p = G.player;
    const out = {};
    const sp = G.world.spawnPoint;
    // a straight lane near the spawn whose corridor is verified clear of colliders for 110 m:
    // cars stand on it 20 m in (the car-hit test comes from 14 m behind), the player 3.2 m to its left
    G.debug.seedRandom(62);
    let L = { x: sp.x, z: sp.z };
    let yaw = sp.yaw;
    const spot = G.debug.findDriveSpot ? G.debug.findDriveSpot(sp.x, sp.z, { length: 110, left: 1.2, right: 1.4 }) : null;
    if (spot) {
      const lp = G.roads.lanePoint(spot.lane, spot.s + 20, {});
      L = { x: lp.x, z: lp.z };
      yaw = Math.atan2(lp.dx, lp.dz);
    } else {
      const r = G.roads.nearestLane(sp.x, sp.z, 200);
      if (r && r.lane) {
        const lp = G.roads.lanePoint(r.lane, r.s, {});
        L = { x: lp.x, z: lp.z };
        yaw = Math.atan2(lp.dx, lp.dz);
      }
    }
    out.lane = spot ? spot.type + ' ' + spot.lane : 'nearest';
    const at = (rt, ahead = 0) => ({ x: L.x - Math.cos(yaw) * rt + Math.sin(yaw) * ahead, z: L.z + Math.sin(yaw) * rt + Math.cos(yaw) * ahead });
    const reset = () => {
      if (p.vehicle) p.exitVehicle({ instant: true });
      if (p.state !== 'foot') p.setState('foot');
      p.health = p.maxHealth;
      const q = at(-3.2);
      p.teleport(q.x, NaN, q.z, yaw);
      G.debug.settle();
      G.debug.advance(0.3, { render: false });
    };
    const side = (d) => at(d - 3.2);
    reset();
    G.vehicles.clear();
    const car = G.vehicles.spawn('sedan', { pos: at(0), yaw });
    G.debug.advance(1, { render: false });
    out.entered = p.enterVehicle(car);
    out.entering = p.entering;
    out.state = p.state;
    G.debug.advance(0.1, { render: true });
    out.charInCar = p.character.group.parent === car.model.group;
    G.debug.advance(2, { render: false });
    out.seated = !p.entering;
    out.ctx = G.input.context;
    out.cam = G.cameraRig.mode;
    G.input.simulate({ throttle: 1 });
    G.debug.advance(2.5, { render: false });
    out.speed = car.speed;
    {
      // diagnostics for a slow start (state left by earlier scenarios)
      const dn = { x: 0, y: -1, z: 0 };
      const hit = G.physics.raycast({ x: car.pos.x, y: car.pos.y + 1, z: car.pos.z }, dn, 6, { excludeBody: car.body });
      const near = [];
      G.physics.overlapSphere(car.pos, 6, (c, e) => near.push((e && e.type) || 'static:' + (c.shape ? c.shape.type : '?')), {});
      const lv = car.body.linvel();
      out.diag = { s: +spot.s.toFixed(1), x: +car.pos.x.toFixed(1), z: +car.pos.z.toFixed(1), y: +car.pos.y.toFixed(2), ground: +G.world.groundAt(car.pos.x, car.pos.z).toFixed(2), under: hit ? ((hit.entity && hit.entity.type) || 'static') + '@' + hit.distance.toFixed(2) : null, surf: G.world.surfaceAt(car.pos.x, car.pos.z), ready: G.chunks.isReady(car.pos.x, car.pos.z), near: near.slice(0, 12), engine: car.engineOn, health: car.health, grav: G.physics.gravityScale, wx: G.weather ? G.weather.current + ':' + (G.weather.wetness || 0).toFixed(2) : null, lv: [lv.x, lv.y, lv.z].map((n) => +n.toFixed(2)), rot: [car.model.group.rotation.x.toFixed(2), car.model.group.rotation.z.toFixed(2)], thr: G.input.throttle, hb: G.input.btn('handbrake').down, scale: G.time.scale, ctl: car.controller && car.controller.state ? car.controller.state : null, driver: car.driver === p, seat: p.seat, ctrlEn: p.controlEnabled, entering: p.entering, props: G.props && G.props.inspect ? G.props.inspect(car.pos, 7).map((r) => r.kind + ':' + r.state + (r.moved ? 'm' : '') + '@' + (r.x - car.pos.x).toFixed(1) + ',' + (r.z - car.pos.z).toFixed(1) + ',' + ((r.y || 0) - car.pos.y).toFixed(1)) : null };
    }
    out.suspended = car.suspended;
    out.follows = p.pos.distanceTo(car.pos) < 0.6;
    G.input.simulate({ brake: 1 });
    G.debug.advance(2.5, { render: false });
    G.input.simulate(null);
    out.exit = p.exitVehicle();
    out.exitState = p.state;
    G.debug.advance(0.8, { render: false });
    out.gap = Math.hypot(p.pos.x - car.pos.x, p.pos.z - car.pos.z);
    out.exitGrounded = p.grounded;
    G.vehicles.clear();
    // bail out at speed
    reset();
    const car2 = G.vehicles.spawn('sedan', { pos: at(0), yaw });
    G.debug.advance(0.8, { render: false });
    p.enterVehicle(car2, 0, { instant: true });
    G.input.simulate({ throttle: 1 });
    G.debug.advance(3, { render: false });
    G.input.simulate(null);
    out.bailSpeed = car2.speed;
    p.exitVehicle();
    G.debug.advance(0.1, { render: false });
    out.bailState = p.state;
    for (let i = 0; i < 30 && p.state !== 'foot'; i++) G.debug.advance(0.5, { render: false });
    out.bailUp = p.state;
    G.vehicles.clear();
    // passenger + carjack
    reset();
    const crimes = [];
    const rc = G.police.reportCrime;
    G.police.reportCrime = function (type, pos, opts) {
      crimes.push(type);
      return rc.call(this, type, pos, opts);
    };
    let stolen = null;
    const offS = G.events.on('vehicle:stolen', (e) => {
      stolen = e;
    });
    const taxi = G.vehicles.spawn('sedan', { pos: at(0), yaw });
    G.debug.advance(0.5, { render: false });
    const npc = G.npcs.spawn({ pos: side(6) });
    npc.enterVehicle(taxi, 0);
    G.debug.advance(0.3, { render: false });
    out.npcDrives = taxi.driver === npc;
    out.passenger = p.enterVehicle(taxi, 1, { instant: true, passenger: true }) && p.seat === 1 && taxi.driver === npc;
    out.passCtx = G.input.context;
    p.exitVehicle({ instant: true });
    G.debug.advance(0.3, { render: false });
    out.jack = p.enterVehicle(taxi);
    G.debug.advance(1.5, { render: false });
    out.jackDriver = taxi.driver === p;
    out.npcOut = npc.vehicle !== taxi;
    out.stolenFrom = !!stolen && stolen.from === npc && stolen.vehicle === taxi;
    out.crimes = crimes.join(',');
    G.police.reportCrime = rc;
    offS();
    p.exitVehicle({ instant: true });
    G.police.clear();
    G.vehicles.clear();
    G.npcs.clear();
    // enterExit (乗る button) prefers a free car in reach over a driven one; its label never says 乗る
    // when it would carjack (hidden while the 奪う pill covers that car, else it reads 奪う)
    reset();
    {
      const occ = G.vehicles.spawn('sedan', { pos: at(-1.0), yaw });
      const free = G.vehicles.spawn('sedan', { pos: at(-3.2, 5.6), yaw });
      G.debug.advance(0.5, { render: false });
      const drv = G.npcs.spawn({ pos: side(8) });
      drv.enterVehicle(occ, 0);
      G.debug.advance(0.4, { render: false });
      const lab = () => {
        const l = G.input.getActionLabel('enterExit');
        return l ? { visible: l.visible, label: l.label === undefined ? null : l.label } : null;
      };
      const ee = {
        drv: occ.driver === drv,
        nearest: p.nearestVehicle(3.6) === occ,
        nearestFree: p.nearestVehicle(3.6, { free: true }) === free,
        jackOcc: p.wouldJack(occ) && !p.wouldJack(free),
        target: p.enterExitTarget() === free,
        both: lab(),
      };
      G.input.simulate({ buttons: { enterExit: true } });
      G.debug.advance(0.1, { render: false });
      G.input.simulate(null);
      G.debug.advance(1.2, { render: false });
      ee.inFree = p.vehicle === free;
      ee.occKept = occ.driver === drv;
      p.exitVehicle({ instant: true });
      G.vehicles.despawn(free);
      reset();
      G.debug.advance(0.4, { render: false });
      ee.onlyOcc = p.enterExitTarget() === occ;
      ee.occLabel = lab();
      ee.pill = G.interaction.current ? G.interaction.current.id : null;
      out.enterExit = ee;
    }
    G.police.clear();
    G.vehicles.clear();
    G.npcs.clear();
    // car surfing: stand on the roof of a bus that drives off
    reset();
    const bus = G.vehicles.spawn('bus', { pos: at(0), yaw });
    G.debug.advance(1, { render: false });
    const busDriver = G.npcs.spawn({ pos: side(7) });
    busDriver.enterVehicle(bus, 0);
    const roofY = bus.pos.y + bus.def.dims.height + 0.6;
    let jumpOnCar = 0;
    const offJ = G.events.on('stimulus', (s) => {
      if (s.kind === 'jumpOnCar') jumpOnCar++;
    });
    p.teleport(bus.pos.x, roofY + 1.5, bus.pos.z, yaw);
    G.debug.advance(2.2, { render: false });
    out.onRoof = p.grounded && p.pos.y > bus.pos.y + 2;
    const rel0 = { x: p.pos.x - bus.pos.x, z: p.pos.z - bus.pos.z };
    const b0 = bus.pos.clone();
    for (let i = 0; i < 40; i++) {
      bus.setControls({ throttle: 0.45, brake: 0, steer: 0 });
      G.debug.advance(0.1, { render: false });
    }
    out.busMoved = bus.pos.distanceTo(b0);
    out.ride = { state: p.state, dy: p.pos.y - bus.pos.y, drift: Math.hypot(p.pos.x - bus.pos.x - rel0.x, p.pos.z - bus.pos.z - rel0.z) };
    out.jumpOnCar = jumpOnCar;
    offJ();
    bus.setControls({ throttle: 0, brake: 1 });
    G.debug.advance(1, { render: false });
    G.vehicles.clear();
    G.npcs.clear();
    // hit by a car → knocked down
    reset();
    // the outcome (where the body lands) depends on the random sequence: fix it here, whatever
    // the sub-tests above consumed
    G.debug.seedRandom(6202);
    const lane = at(0);
    p.teleport(lane.x, NaN, lane.z, yaw);
    G.debug.advance(0.3, { render: false });
    const hitCar = G.vehicles.spawn('sedan', { pos: at(0, -14), yaw });
    G.debug.advance(0.6, { render: false });
    const hp = p.health;
    hitCar.body.setLinvel({ x: Math.sin(yaw) * 16, y: 0, z: Math.cos(yaw) * 16 }, true);
    const seen = {};
    let hitT = -1;
    for (let i = 0; i < 90; i++) {
      G.debug.advance(1 / 60, { render: false });
      seen[p.state] = 1;
      // the (driverless) car brakes after the impact like a driver would; coasting on, it can
      // carry the body on its bonnet for seconds and run it over again
      if (hitT < 0 && p.state === 'ragdoll') hitT = i;
      if (hitT >= 0 && i === hitT + 12) hitCar.setControls({ throttle: 0, brake: 1, handbrake: true });
    }
    out.hit = { seen: Object.keys(seen).join(','), dmg: hp - p.health };
    let upT = 0;
    for (; upT < 40 && p.state !== 'foot'; upT++) G.debug.advance(0.5, { render: false });
    out.hitUp = p.state;
    out.hit.upAfter = upT * 0.5;
    G.vehicles.clear();
    reset();
    return out;
  });
  h.log('vehicles: ' + JSON.stringify(veh));
  h.assert(veh.entered && veh.entering && veh.state === 'vehicle' && veh.charInCar && veh.seated, 'enterVehicle: walk to the door + get in, seated afterwards');
  h.assert(veh.ctx === 'car' && veh.cam === 'vehicle' && veh.speed > 4 && veh.follows, 'drives (' + veh.speed.toFixed(1) + ' m/s), car context + chase camera');
  h.assert(veh.exit && veh.exitState === 'foot' && veh.gap > 0.9 && veh.gap < 6 && veh.exitGrounded, 'exits beside the car (' + veh.gap.toFixed(2) + ' m)');
  h.assert(veh.bailSpeed > 8 && veh.bailState === 'ragdoll' && veh.bailUp === 'foot', 'bailing out at ' + veh.bailSpeed.toFixed(1) + ' m/s knocks the player down, gets up');
  h.assert(veh.npcDrives && veh.passenger && veh.passCtx === 'passenger', 'rides as a passenger in seat 1 (' + veh.passCtx + ' context: look, drive-by, exit)');
  h.assert(veh.jack && veh.jackDriver && veh.npcOut && veh.stolenFrom && /carjack/.test(veh.crimes), 'carjack: driver pulled out, vehicle:stolen + crime (' + veh.crimes + ')');
  {
    const ee = veh.enterExit || {};
    const noRide = (l) => !l || l.visible === false || l.label === '奪う';
    h.log('enterExit choice: ' + JSON.stringify(ee));
    h.assert(ee.drv && ee.nearest && ee.nearestFree && ee.jackOcc && ee.target, 'nearestVehicle({free}) skips the driven car; enterExitTarget prefers the free car in reach');
    h.assert(ee.both && ee.both.visible === true && ee.both.label !== '奪う', 'a free car in reach: the enterExit button stays 乗る ' + JSON.stringify(ee.both));
    h.assert(ee.inFree && ee.occKept, 'pressing enterExit with a free car at ~3 m and a driven car at ~1.5 m enters the free car (no carjack)');
    h.assert(ee.onlyOcc && noRide(ee.occLabel), 'only a driven car in reach: the enterExit button is hidden or reads 奪う, never 乗る ' + JSON.stringify(ee.occLabel) + ' pill ' + ee.pill);
  }
  h.assert(veh.onRoof && veh.busMoved > 5 && veh.ride.state === 'foot' && veh.ride.dy > 2 && veh.ride.drift < 1.2 && veh.jumpOnCar > 0, 'rides on a moving bus roof ' + JSON.stringify(veh.ride) + ' bus ' + veh.busMoved.toFixed(1) + ' m');
  h.assert(/ragdoll/.test(veh.hit.seen) && veh.hit.dmg > 5 && veh.hitUp === 'foot', 'a car hit knocks the player down ' + JSON.stringify(veh.hit));

  // ---- death → hospital, arrest → police station, vitals ---------------------------------------------------------
  const flows = await h.evalG((G) => {
    const p = G.player;
    const out = {};
    const sp = G.world.spawnPoint;
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.3, { render: false });
    G.economy.set(10000, 'test');
    let died = 0;
    let respawned = 0;
    const o1 = G.events.on('player:died', () => died++);
    const o2 = G.events.on('player:respawn', () => respawned++);
    p.kill({ type: 'test' });
    G.debug.advance(0.5, { render: false });
    out.dead = p.state === 'dead' && !p.alive;
    out.deathCam = G.cameraRig.mode === 'cinematic';
    for (let i = 0; i < 20 && p.state !== 'foot'; i++) G.debug.advance(0.5, { render: false });
    out.back = p.state === 'foot' && p.alive && p.health === p.maxHealth;
    out.fee = 10000 - G.economy.money;
    const hosp = G.world.nearestPoi(p.pos.x, p.pos.z, 'hospital');
    out.hospital = hosp ? Math.hypot(hosp.x - p.pos.x, hosp.z - p.pos.z) : -1;
    out.events = [died, respawned];
    out.camBack = G.cameraRig.mode;
    // arrest
    G.economy.set(10000, 'test');
    out.arrest = p.arrest();
    out.busted = p.state === 'busted';
    for (let i = 0; i < 20 && p.state !== 'foot'; i++) G.debug.advance(0.5, { render: false });
    out.free = p.state === 'foot';
    out.fine = 10000 - G.economy.money;
    const pol = G.world.nearestPoi(p.pos.x, p.pos.z, 'police_station');
    out.station = pol ? Math.hypot(pol.x - p.pos.x, pol.z - p.pos.z) : -1;
    o1();
    o2();
    // vitals: armor absorbs, regen after a while, invincibility
    p.health = 100;
    p.armor = 50;
    let hurt = null;
    const o3 = G.events.on('player:hurt', (e) => {
      hurt = { amount: e.amount, dx: e.dir ? e.dir.x : 0 };
    });
    G.combat.dealDamage(p, 20, { type: 'bullet', dir: { x: 1, y: 0, z: 0 } });
    o3();
    out.armor = [p.armor, p.health];
    out.hurt = hurt;
    p.setInvincible(true);
    G.combat.dealDamage(p, 50, { type: 'bullet' });
    out.invHealth = p.health;
    p.setInvincible(false);
    p.armor = 0;
    p.health = 30;
    G.debug.advance(8, { render: false });
    out.regen = p.health;
    p.health = p.maxHealth;
    G.economy.set(G.economy.startMoney, 'test');
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.3, { render: false });
    return out;
  });
  h.log('flows: ' + JSON.stringify(flows));
  h.assert(flows.dead && flows.deathCam && flows.back && flows.events[0] === 1 && flows.events[1] === 1 && flows.camBack === 'follow', 'death: ragdoll + death camera → respawn');
  h.assert(flows.fee === 1000 && flows.hospital >= 0 && flows.hospital < 60, 'respawn at the nearest hospital (' + flows.hospital.toFixed(1) + ' m), 10 % fee (' + flows.fee + ')');
  h.assert(flows.arrest && flows.busted && flows.free && flows.fine > 0 && flows.station >= 0 && flows.station < 60, 'arrest → police station + fine (' + flows.fine + ', ' + flows.station.toFixed(1) + ' m)');
  h.assert(flows.armor[0] < 50 && flows.armor[1] > 80 && flows.hurt && flows.hurt.dx > 0.9 && flows.invHealth === flows.armor[1], 'armor absorbs damage, player:hurt carries the direction, invincibility ' + JSON.stringify(flows.armor));
  h.assert(flows.regen > 35 && flows.regen <= 60, 'health regenerates slowly up to 60 % (' + flows.regen.toFixed(1) + ')');

  // ---- abilities in combat, emote wheel, teleport with fade, first-person / free camera ------------------------
  const misc = await h.evalG(async (G) => {
    const p = G.player;
    const out = {};
    const sp = G.world.spawnPoint;
    G.debug.seedRandom(63);
    p.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.advance(0.3, { render: false });
    p.health = 100;
    p.armor = 0;
    const npc = G.npcs.spawn({ pos: { x: p.pos.x + Math.sin(p.yaw) * 1.1, z: p.pos.z + Math.cos(p.yaw) * 1.1 }, yaw: p.yaw + Math.PI });
    G.debug.advance(0.2, { render: false });
    let booms = 0;
    const off = G.events.on('explosion', () => booms++);
    p.setAbility('explosivePunch', true);
    G.combat.melee(p, { damage: 10 });
    G.debug.advance(0.5, { render: false });
    p.setAbility('explosivePunch', false);
    off();
    out.punch = { booms, health: p.health, state: p.state };
    G.npcs.clear();
    if (p.state !== 'foot') {
      for (let i = 0; i < 12 && p.state !== 'foot'; i++) G.debug.advance(0.5, { render: false });
    }
    // emote wheel (wheel or list fallback)
    out.wheel = p.emoteWheel();
    out.wheelUi = !!G.ui.panelOpen || typeof G.ui.wheel === 'function';
    if (G.ui.panelOpen) G.ui.closePanel();
    // teleport with fade
    // (to a lane point with clear room around it: open ground for the camera checks)
    const tp = (G.debug.findDriveSpot && G.debug.findDriveSpot(sp.x, sp.z, { length: 30 })) || { x: sp.x + 5, z: sp.z + 5 };
    await p.teleport(tp.x, NaN, tp.z, 0, { fade: true });
    out.fadeTp = Math.hypot(p.pos.x - tp.x, p.pos.z - tp.z) < 0.5;
    // camera modes (advance until the first-person camera sits at the head, bounded)
    G.cameraRig.setMode('first');
    const head = p.character.bone('head');
    const hp = new G.renderer.THREE.Vector3();
    for (let i = 0; i < 20; i++) {
      G.debug.advance(i === 0 ? 0.3 : 0.1, { render: true });
      if (head) head.getWorldPosition(hp);
      if (head && G.camera.position.distanceTo(hp) < 0.3) break;
    }
    const headBone = (p.character.skeleton.bones || []).find((b) => b.name === 'head');
    out.first = { mode: G.cameraRig.mode, d: head ? G.camera.position.distanceTo(hp) : -1, headScale: headBone ? headBone.scale.x : -1 };
    G.cameraRig.setMode('follow');
    G.debug.advance(0.3, { render: true });
    out.headBack = headBone ? headBone.scale.x : -1;
    const f = G.cameraRig.free;
    G.cameraRig.setMode('free');
    f.pos.set(p.pos.x + 10, p.pos.y + 20, p.pos.z);
    f.yaw = 0.5;
    f.pitch = 0.4;
    f.fov = 50;
    G.debug.advance(0.1, { render: true });
    out.free = { d: G.camera.position.distanceTo(f.pos), fov: G.camera.fov };
    G.cameraRig.setMode('follow', { blend: 0 });
    G.debug.advance(0.3, { render: true });
    out.follow = { d: G.camera.position.distanceTo(p.pos), above: G.camera.position.y - p.pos.y, far: G.camera.far };
    return out;
  });
  h.log('misc: ' + JSON.stringify(misc));
  h.assert(misc.punch.booms === 1 && misc.punch.health === 100, 'explosivePunch blows up the hit, the puncher is spared ' + JSON.stringify(misc.punch));
  h.assert(misc.wheel && misc.wheelUi, 'emote wheel opens');
  h.assert(misc.fadeTp, 'teleport with fade');
  h.assert(misc.first.mode === 'first' && misc.first.d < 0.4 && misc.first.headScale < 0.1 && misc.headBack > 0.5, 'first person from the head (head hidden) ' + JSON.stringify(misc.first));
  h.assert(misc.free.d < 0.05 && Math.abs(misc.free.fov - 50) < 0.5, 'free camera follows cameraRig.free ' + JSON.stringify(misc.free));
  h.assert(misc.follow.d > 2.5 && misc.follow.d < 7 && misc.follow.above > 0.5 && misc.follow.far >= 9000, 'follow camera behind / above the player ' + JSON.stringify(misc.follow));
  // ---- camera settings, aim zoom, vehicle hints, indoor framing, interaction suspend ---------------
  const cam = await h.evalG((G) => {
    const p = G.player;
    const S = G.settings;
    const out = {};
    const keep = { shake: S.get('cameraShake', 1), auto: S.get('autoAim', 0.5), assist: S.get('aimAssist', null) };
    // on the ground at the spawn (the sky test floor is gone by now)
    const sp = G.world.spawnPoint;
    const home = () => {
      if (p.vehicle) p.exitVehicle({ instant: true });
      if (p.state !== 'foot') p.setState('foot');
      p.health = 100;
      p.teleport(sp.x, NaN, sp.z, sp.yaw);
      G.cameraRig.setMode('follow', { blend: 0 });
      G.cameraRig.yaw = sp.yaw;
      G.input.simulate(null);
      G.debug.advance(0.5, { render: false });
    };
    home();
    // camera shake × 画面の揺れ: applied amplitude / raw trauma offset = the setting
    out.shake = {};
    for (const v of [1, 0.5, 0]) {
      S.set('cameraShake', v);
      G.cameraRig.shake(0.8, 1);
      let a = 0;
      let r = 0;
      for (let i = 0; i < 12; i++) {
        G.debug.advance(1 / 60, { render: false });
        const o = G.fx && G.fx.shakeOffset;
        if (G.cameraRig.consumesFxShake && o) r += Math.hypot(o.x, o.y, o.z);
        a += G.cameraRig.shakeApplied;
      }
      out.shake[v] = { a: +a.toFixed(5), r: +r.toFixed(5), scale: G.cameraRig.shakeScale };
    }
    S.set('cameraShake', keep.shake);
    G.debug.advance(1, { render: false });
    // aim pull reads 自動照準 'autoAim' (not 'aimAssist')
    const THREE = G.renderer.THREE;
    const off = 0.28;
    const npc = G.npcs.spawn({ pos: new THREE.Vector3(p.pos.x + Math.sin(p.yaw + off) * 9, p.pos.y, p.pos.z + Math.cos(p.yaw + off) * 9), yaw: Math.PI });
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    out.pull = {};
    for (const [auto, assist] of [[0, 1], [1, 0]]) {
      S.set('autoAim', auto);
      S.set('aimAssist', assist);
      G.cameraRig.yaw = p.yaw;
      G.input.simulate({ buttons: { aim: true } });
      G.debug.advance(0.1, { render: false });
      p.setLockTarget(npc);
      G.cameraRig.yaw = p.yaw;
      let pull = 0;
      for (let i = 0; i < 20; i++) {
        G.debug.advance(1 / 60, { render: false });
        pull = Math.max(pull, G.cameraRig.aimPull);
      }
      const ty = Math.atan2(npc.pos.x - p.pos.x, npc.pos.z - p.pos.z);
      out.pull[auto] = { pull, err: +Math.abs(wrap(ty - G.cameraRig.yaw)).toFixed(3), mode: G.cameraRig.mode };
      p.setLockTarget(null);
      G.input.simulate(null);
      G.debug.advance(0.3, { render: false });
    }
    S.set('autoAim', keep.auto);
    S.set('aimAssist', keep.assist === null ? 0 : keep.assist);
    G.npcs.despawn(npc);
    // scoped zoom = G.weapons.aimFov: the sniper (26°) and a rifle patched with a scope (40°)
    const inv = G.inventory;
    const prevW = inv.current;
    const rdef = G.weapons.defs && G.weapons.defs.rifle;
    const prevZoom = rdef ? rdef.zoomFov : undefined;
    if (rdef) rdef.zoomFov = 40;
    out.scope = {};
    for (const id of ['sniper', 'rifle']) {
      inv.give(id, 1);
      inv.equip(id);
      G.input.simulate({ buttons: { aim: true } });
      G.debug.advance(0.6, { render: false });
      out.scope[id] = { aimFov: G.weapons.aimFov, fov: +G.camera.fov.toFixed(1), scoped: G.cameraRig.scoped, mode: G.cameraRig.mode };
      G.input.simulate(null);
      G.debug.advance(0.4, { render: false });
    }
    out.scope.after = { scoped: G.cameraRig.scoped, fov: +G.camera.fov.toFixed(1) };
    // portrait over-the-shoulder pistol aim: the character takes ≤ 25 % of the frame width
    inv.give('pistol', 1);
    inv.equip('pistol');
    G.input.simulate({ buttons: { aim: true } });
    G.debug.advance(0.8, { render: false });
    {
      const ch = p.character;
      const v3 = new THREE.Vector3();
      G.camera.updateMatrixWorld();
      let x0 = 1;
      let x1 = -1;
      for (const b of ['head', 'chest', 'hips', 'handL', 'handR', 'footL', 'footR', 'back', 'spine']) {
        const bn = ch.bone(b);
        if (!bn) continue;
        bn.getWorldPosition(v3);
        v3.project(G.camera);
        x0 = Math.min(x0, v3.x);
        x1 = Math.max(x1, v3.x);
      }
      out.aimWidth = { frac: +((x1 - x0) / 2).toFixed(3), x0: +x0.toFixed(2), x1: +x1.toFixed(2), aspect: +G.camera.aspect.toFixed(2), mode: G.cameraRig.mode };
    }
    G.input.simulate(null);
    G.debug.advance(0.4, { render: false });
    if (rdef) {
      if (prevZoom === undefined) delete rdef.zoomFov;
      else rdef.zoomFov = prevZoom;
    }
    inv.equip(prevW || 'fist');
    // vehicle.cameraHints drive the chase rig (heli, plane, boat); without them def.dims decide
    out.hints = {};
    home();
    const vs = (G.debug.findClearSpot && G.debug.findClearSpot(sp.x + 25, sp.z + 25, { radius: 9 })) || { x: sp.x + 25, z: sp.z + 25 };
    for (const id of ['helicopter', 'prop_plane', 'speedboat']) {
      const gy = G.world.groundAt ? G.world.groundAt(vs.x, vs.z) : G.world.heightAt(vs.x, vs.z);
      const v = G.debug.spawnVehicle(id, { pos: { x: vs.x, y: gy + 1.2, z: vs.z }, yaw: 0 });
      if (!v) continue;
      G.debug.enterVehicle(v);
      G.debug.advance(0.4, { render: false });
      const hint = v.cameraHints ? Object.assign({}, v.cameraHints) : null;
      const rig = G.cameraRig.rig || {};
      const a = { veh: p.vehicle === v, hinted: !!rig.hinted, dist: +(rig.dist || 0).toFixed(2), fov: +(rig.fov || 0).toFixed(1), pitch: +(rig.pitch || 0).toFixed(3), height: +(rig.height || 0).toFixed(2), lag: rig.lag };
      const saved = v.cameraHints;
      v.cameraHints = null;
      G.debug.advance(0.1, { render: false });
      const b = { hinted: !!rig.hinted, dist: +(rig.dist || 0).toFixed(2), fov: +(rig.fov || 0).toFixed(1), pitch: +(rig.pitch || 0).toFixed(3), height: +(rig.height || 0).toFixed(2), lag: rig.lag };
      v.cameraHints = saved;
      p.exitVehicle({ instant: true });
      G.vehicles.despawn(v);
      G.debug.advance(0.1, { render: false });
      out.hints[id] = { hint, a, b };
    }
    home();
    // interaction: reentrant suspend / resume tokens on top of the plain enabled flag
    const I = G.interaction;
    const e0 = I.enabled;
    I.suspend('t1');
    I.suspend('t1');
    I.suspend('t2');
    const s1 = I.enabled;
    I.resume('t1');
    const s2 = I.enabled;
    I.resume('t2');
    const s3 = I.enabled;
    I.resume('t1');
    const s4 = I.enabled;
    I.resume('t1'); // extra resume: ignored
    I.enabled = false;
    I.suspend('t3');
    I.resume('t3');
    const s5 = I.enabled;
    I.enabled = true;
    out.inter = { e0, s1, s2, s3, s4, s5, end: I.enabled, by: I.suspendedBy.length };
    // indoor framing in the nearest konbini: shorter boom, lens inside the room
    const poi = G.world.poisOfType('convenience_store').slice().sort((q, r) => Math.hypot(q.x - sp.x, q.z - sp.z) - Math.hypot(r.x - sp.x, r.z - sp.z))[0];
    out.indoor = null;
    if (poi && G.interiors) {
      const door = G.interiors.doorSpot(poi.id);
      if (door) {
        G.debug.teleport(door.x, door.z);
        G.debug.settle(20000);
        const c = G.interiors.counterSpot(poi.id) || door;
        const x = c.x + (door.x - c.x) * 0.4;
        const z = c.z + (door.z - c.z) * 0.4;
        p.teleport(x, NaN, z, Math.atan2(c.x - door.x, c.z - door.z));
        G.cameraRig.yaw = p.yaw;
        G.cameraRig.snap();
        G.debug.advance(1.5, { render: false });
        const cp = G.camera.position;
        const room = G.interiors.at(cp.x, cp.z, cp.y);
        out.indoor = { isIn: G.interiors.isIndoors, rig: G.cameraRig.indoors, dist: +G.cameraRig.distance.toFixed(2), camRoom: room ? room.poi.id : null, poi: poi.id, camAbove: +(cp.y - p.pos.y).toFixed(2) };
        G.debug.teleport(door.x + (door.x - c.x) * 2, door.z + (door.z - c.z) * 2);
        G.debug.advance(0.5, { render: false });
        out.outdoor = { rig: G.cameraRig.indoors, dist: +G.cameraRig.distance.toFixed(2) };
      }
    }
    return out;
  });
  h.log('camera: ' + JSON.stringify(cam));
  {
    const sh = cam.shake;
    h.assert(sh[1].a > 0 && sh[0].a === 0, 'camera shake on at 1, off at 0 (' + JSON.stringify(sh) + ')');
    const half = sh[0.5].r > 0 ? sh[0.5].a / sh[0.5].r : sh[0.5].a / Math.max(1e-6, sh[1].a);
    h.assert(Math.abs(half - 0.5) < 0.12 && sh[0.5].scale === 0.5, 'shake amplitude scales with cameraShake 0.5 (ratio ' + half.toFixed(3) + ')');
    h.assert(cam.pull[0].pull === 0 && cam.pull[1].pull > 0.9, 'aim pull follows autoAim (0 → none even with aimAssist 1, 1 → full) ' + JSON.stringify(cam.pull));
    h.assert(cam.pull[1].err < cam.pull[0].err - 0.05, 'autoAim 1 turns the aim camera onto the target (err ' + cam.pull[1].err + ' vs ' + cam.pull[0].err + ')');
    const sc = cam.scope;
    h.assert(sc.sniper.scoped && sc.sniper.aimFov === 26 && Math.abs(sc.sniper.fov - 26) < 1.5, 'sniper scope zooms to G.weapons.aimFov 26° ' + JSON.stringify(sc.sniper));
    h.assert(sc.rifle.scoped && sc.rifle.aimFov === 40 && Math.abs(sc.rifle.fov - 40) < 1.5, 'a scoped rifle (zoomFov 40) zooms to 40° ' + JSON.stringify(sc.rifle));
    h.assert(!sc.after.scoped && sc.after.fov > 45, 'scope released after aiming ' + JSON.stringify(sc.after));
    const aw = cam.aimWidth;
    h.assert(aw && aw.mode === 'aim' && (aw.aspect > 1 || aw.frac <= 0.25), 'portrait aim: the character spans ≤ 25 % of the frame width ' + JSON.stringify(aw));
    for (const id of ['helicopter', 'prop_plane', 'speedboat']) {
      const r = cam.hints[id];
      h.assert(r && r.hint && r.a.veh && r.a.hinted && !r.b.hinted, id + ': cameraHints applied, def.dims fallback without them ' + JSON.stringify(r));
      if (r && r.hint && r.hint.dist) h.assert(Math.abs(r.a.dist - r.hint.dist) < 0.6, id + ': rig distance = hint ' + r.hint.dist + ' (' + r.a.dist + ')');
      if (r && r.hint) {
        const hh = r.hint;
        // every field the hint sets is what the rig uses (the boat's hinted distance happens to sit
        // close to its dims default, so its height / lag show the difference)
        const used = (hh.height === undefined || Math.abs(r.a.height - hh.height) < 0.05) && (hh.pitch === undefined || Math.abs(r.a.pitch - hh.pitch) < 0.01) && (hh.fov === undefined || Math.abs(r.a.fov - hh.fov) < 0.5) && (hh.lag === undefined || Math.abs(r.a.lag - hh.lag) < 0.01);
        h.assert(used, id + ': the rig takes the hinted height / pitch / fov / lag ' + JSON.stringify([hh, r.a]));
        const diff = Math.abs(r.a.dist - r.b.dist) > 0.5 || Math.abs(r.a.fov - r.b.fov) > 1 || Math.abs(r.a.height - r.b.height) > 0.2 || Math.abs(r.a.lag - r.b.lag) > 0.2;
        h.assert(diff, id + ': hinted rig differs from the dims default (' + JSON.stringify([r.a, r.b]) + ')');
      }
    }
    const it = cam.inter;
    h.assert(it.e0 && !it.s1 && !it.s2 && !it.s3 && it.s4 && !it.s5 && it.end && it.by === 0, 'interaction suspend/resume tokens nest and enabled stays the base switch ' + JSON.stringify(it));
    if (cam.indoor) {
      const d = cam.indoor;
      h.assert(d.isIn && d.rig && d.dist <= 3.1 && d.camRoom === d.poi && d.camAbove < 2.2, 'indoor framing: short, low boom with the lens inside the room ' + JSON.stringify(d));
      h.assert(!cam.outdoor.rig, 'indoor framing ends outside ' + JSON.stringify(cam.outdoor));
    } else h.log('indoor framing: no konbini reachable');
  }

  await h.evalG((G) => G.debug.seedRandom(null));
};
