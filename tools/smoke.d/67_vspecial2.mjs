// Special vehicles stage 2 (module vspecial): tank rests on its suspension, drives, neutral-steers,
// crushes a car, fires the cannon (shell explodes at the aim point) and the coax MG; apc drives;
// hover car hovers on land and on water and jumps; UFO hovers, flies, the tractor beam lifts a
// prop / a vehicle and drops them; armed helicopter fires rockets + gun; no NaN; cleanup.

export const timeout = 300;

export default async (page, h) => {
  const r = await h.evalG((G) => {
    const out = { errors: [] };
    // explicit set-up (independent of earlier scenarios): seeded, no wanted level, on foot
    G.debug.seedRandom(6702);
    if (G.police && G.police.clear) G.police.clear();
    if (G.player.vehicle) G.player.exitVehicle({ instant: true });
    G.vehicles.clear();
    const st = (d) => G.debug.advance(d, { render: false });
    const hold0 = G.vehicles.holdOutsidePhysics;
    G.vehicles.holdOutsidePhysics = false;
    G.debug.noSecrets = true;
    const home = G.player.pos.clone();
    const made = [];
    const spawn = (id, x, y, z, yaw, o) => {
      const v = G.vehicles.spawn(id, Object.assign({ pos: { x, y, z }, yaw: yaw || 0 }, o || {}));
      if (v) made.push(v);
      return v;
    };
    const finite = (v) => Number.isFinite(v.pos.x) && Number.isFinite(v.pos.y) && Number.isFinite(v.pos.z) && Number.isFinite(v.velocity.x);
    const r2 = (x) => Math.round(x * 100) / 100;
    const booms = [];
    const onBoom = (e) => booms.push({ x: e.pos.x, y: e.pos.y, z: e.pos.z, r: e.radius });
    G.events.on('explosion', onBoom);
    try {
      // ---- tank --------------------------------------------------------------------------------
      G.debug.teleport(3500, 1450);
      G.debug.settle();
      const X = 3500;
      const Z = 1380;
      const gy = G.world.groundAt(X, Z);
      const tank = spawn('tank', X, gy + 0.4, Z, 0);
      st(2);
      const tc = tank.controller;
      out.tankCtl = tank.controllerName;
      out.tankRest = { contacts: tc.contacts, ride: r2(tank.pos.y - G.world.groundAt(tank.pos.x, tank.pos.z)), pitch: r2(tc.f.pitch), bank: r2(tc.f.bank) };
      tank.setEngine(true);
      const z0 = tank.pos.z;
      for (let i = 0; i < 120; i++) { tank.setControls({ throttle: 1 }); st(0.05); }
      out.tankKmh = Math.round(tank.speed * 3.6);
      out.tankRun = r2(tank.pos.z - z0);
      for (let i = 0; i < 60; i++) { tank.setControls({ throttle: 0, brake: 0 }); st(0.05); }
      out.tankStop = r2(Math.abs(tank.speed));
      // neutral steer
      const p0 = tank.pos.clone();
      const y0 = tank.yaw;
      for (let i = 0; i < 60; i++) { tank.setControls({ throttle: 0, brake: 0, steer: 1 }); st(0.05); }
      let dyaw = tank.yaw - y0;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      out.tankTurn = { dyaw: r2(dyaw), drift: r2(tank.pos.distanceTo(p0)) };
      for (let i = 0; i < 20; i++) { tank.setControls({ steer: 0 }); st(0.05); }
      // crush a car parked in the path
      const fy = tank.yaw;
      const fx = Math.sin(fy);
      const fz = Math.cos(fy);
      const cx = tank.pos.x + fx * 9;
      const cz = tank.pos.z + fz * 9;
      const car = spawn('sedan', cx, G.world.groundAt(cx, cz) + 0.3, cz, fy + Math.PI / 2);
      st(1);
      const h0 = car.health;
      for (let i = 0; i < 140 && tc.crushCount === 0; i++) { tank.setControls({ throttle: 0.6 }); st(0.05); }
      for (let i = 0; i < 50; i++) { tank.setControls({ throttle: 0.6 }); st(0.05); }
      out.crush = { count: tc.crushCount, health: Math.round(car.health) + '/' + Math.round(h0), roof: r2(car.zoneDamage ? car.zoneDamage.roof : 0), flat: r2(car.model.group.scale.y), carFinite: finite(car), passed: r2((car.pos.x - tank.pos.x) * fx + (car.pos.z - tank.pos.z) * fz) };
      for (let i = 0; i < 40; i++) { tank.setControls({ throttle: 0, brake: 1 }); st(0.05); }
      tank.setControls({ brake: 0 });
      // cannon: aim at a ground point 90 m to the side, fire when the turret is on target
      const ax = tank.pos.x + 90;
      const az = tank.pos.z + 20;
      const aim = { x: ax, y: G.world.groundAt(ax, az), z: az };
      const ws = tank.weaponSet;
      tank.driver = tank.driver || null;
      ws.setAimTarget(aim);
      const npc = G.npcs && G.npcs.spawn ? G.npcs.spawn({ pos: { x: tank.pos.x - 3, y: NaN, z: tank.pos.z - 6 } }) : null;
      if (npc) tank.enter(npc, 1, { instant: true });
      let fired = false;
      let t = 0;
      for (; t < 12 && !fired; t += 0.05) {
        fired = tank.weapons[0].fire(aim);
        st(0.05);
      }
      out.fireT = r2(t);
      out.fired = fired;
      out.reloading = r2(tank.weapons[0].reloading);
      out.proj = G.vehicleWeapons.count;
      const n0 = booms.length;
      for (let i = 0; i < 40 && booms.length === n0; i++) st(0.05);
      const b = booms[booms.length - 1];
      out.shell = b && booms.length > n0 ? { miss: r2(Math.hypot(b.x - aim.x, b.z - aim.z)), r: b.r } : null;
      // coax MG (hitscan through G.combat.fire)
      let mg = 0;
      for (let i = 0; i < 40; i++) { if (tank.weapons[1].fire(aim)) mg++; st(0.05); }
      out.mg = mg;
      out.tankHud = !!tank.hud && Number.isFinite(tank.hud.speed) && tank.hud.weapon === 'tank_cannon';
      out.tankFinite = finite(tank);
      if (npc) tank.exit(npc, { instant: true });

      // ---- apc -------------------------------------------------------------------------------
      const apc = spawn('apc', X + 30, G.world.groundAt(X + 30, Z) + 0.5, Z, 0);
      st(1.5);
      apc.setEngine(true);
      const az0 = apc.pos.z;
      for (let i = 0; i < 100; i++) { apc.setControls({ throttle: 1 }); st(0.05); }
      out.apc = { ctl: apc.controllerName, seats: apc.seats.length, kmh: Math.round(apc.speed * 3.6), run: r2(apc.pos.z - az0), contacts: apc.controller.contacts, weapons: apc.weapons.map((w) => w.id).join(','), finite: finite(apc) };
      apc.setControls({ throttle: 0, brake: 1 });

      // ---- UFO: hover, tractor beam lifts a car + a cow (+ a prop when the props module spawns one)
      const ux = X + 70;
      const uz = Z + 60;
      const ugy = G.world.groundAt(ux, uz);
      const ufo = spawn('ufo', ux, ugy + 14, uz, 0);
      ufo.setEngine(true);
      const kei = spawn('kei_car', ux + 2, G.world.groundAt(ux + 2, uz) + 0.4, uz, 1.2);
      const cow = G.animals && G.animals.spawn ? G.animals.spawn('cow', { pos: { x: ux - 2, y: ugy, z: uz + 1 } }) : null;
      let prop = null;
      try {
        prop = G.props && G.props.spawn && G.props.kinds && G.props.kinds.length ? G.props.spawn(G.props.kinds[0], { x: ux, y: ugy + 0.5, z: uz - 2 }, 0, { dynamic: true }) : null;
      } catch (_) {
        prop = null;
      }
      st(1.5);
      const uc = ufo.controller;
      const hoverY = ufo.pos.y - ugy;
      uc.beam.engage();
      const kh0 = kei.pos.y;
      const ch0 = cow ? cow.pos.y : 0;
      const ph0 = prop && prop.pos ? prop.pos.y : 0;
      st(4);
      out.ufo = { ctl: ufo.controllerName, hoverY: r2(hoverY), cap: uc.beam.captured.length, carUp: r2(kei.pos.y - kh0), cowUp: cow ? r2(cow.pos.y - ch0) : null, propUp: prop && prop.pos ? r2(prop.pos.y - ph0) : null };
      uc.beam.release();
      st(3);
      out.ufo.carDown = r2(kei.pos.y - G.world.groundAt(kei.pos.x, kei.pos.z));
      out.ufo.cowDown = cow ? r2(cow.pos.y - G.world.groundAt(cow.pos.x, cow.pos.z)) : null;
      out.ufo.held = uc.beam.captured.length;
      // the beam gathers car, cow and prop in one column, so the car may come to rest on top of
      // the cow or the prop: "dropped" = nothing holds it up in the air any more, i.e. it rests
      // on whatever is right below it (a downward ray that ignores the car itself)
      const below = G.physics.raycast({ x: kei.pos.x, y: kei.pos.y + 0.5, z: kei.pos.z }, { x: 0, y: -1, z: 0 }, 30, { excludeBody: kei.body });
      out.ufo.carRest = below ? r2(kei.pos.y - below.point.y) : null;
      out.ufo.carOn = below ? (below.entity && (below.entity.type + ':' + (below.entity.kind || (below.entity.def && below.entity.def.id) || ''))) || 'world' : 'none';
      // a car dropped from ~9 m often lands on its roof: its origin (the floor) is then a car
      // height above the ground — still dropped, as long as it is at rest
      out.ufo.carFlipped = !!kei.upsideDown;
      out.ufo.carVy = r2(Math.abs(kei.velocity.y));
      // fly forward, then the death ray
      const up0 = ufo.pos.clone();
      for (let i = 0; i < 60; i++) { ufo.setControls({ pitch: -1 }); st(0.05); }
      out.ufo.flew = r2(Math.hypot(ufo.pos.x - up0.x, ufo.pos.z - up0.z));
      out.ufo.kmh = Math.round(ufo.speed * 3.6);
      for (let i = 0; i < 60; i++) { ufo.setControls({ pitch: 0 }); st(0.05); }
      out.ufo.stopKmh = Math.round(ufo.speed * 3.6);
      const ray = ufo.weapons[0];
      const rayAim = { x: ufo.pos.x + 20, y: G.world.groundAt(ufo.pos.x + 20, ufo.pos.z), z: ufo.pos.z };
      let rayOn = 0;
      for (let i = 0; i < 20; i++) { if (ray.fire(rayAim)) rayOn++; st(0.05); }
      out.ufo.ray = { id: ray.id, on: rayOn, energy: r2(ray.energy) };
      uc.setCloak(true);
      st(1);
      out.ufo.cloaked = !!ufo.cloaked;
      uc.setCloak(false);
      st(0.5);
      out.ufo.uncloaked = !ufo.cloaked;
      out.ufo.finite = finite(ufo);
      if (cow && G.animals.despawn) G.animals.despawn(cow);

      // ---- hover car: hovers on land and over water, jumps ----------------------------------
      const W = G.world;
      let coast = null;
      const ports = W.districts.filter((d) => d.style === 'port' || d.style === 'beach' || d.type === 'coast');
      for (const d of ports) {
        for (let k = 0; k < 500 && !coast; k++) {
          const a = k * 2.399;
          const rr = d.radius * (0.3 + 1.2 * ((k * 0.618) % 1));
          const x = d.center.x + Math.cos(a) * rr;
          const z = d.center.z + Math.sin(a) * rr;
          if (!W.isWater(x, z)) continue;
          for (let j = 0; j < 8; j++) {
            const b = (j * Math.PI) / 4;
            const lx = x + Math.cos(b) * 45;
            const lz = z + Math.sin(b) * 45;
            if (!W.isWater(lx, lz) && !W.isWater(x + Math.cos(b) * 22, z + Math.sin(b) * 22) && W.groundAt(lx, lz) < 6 && W.groundAt(lx, lz) > 0.5) {
              coast = { x, z, lx, lz };
              break;
            }
          }
        }
        if (coast) break;
      }
      if (coast) {
        G.debug.teleport(coast.lx + 20, coast.lz + 20);
        G.debug.settle();
        const hyaw = Math.atan2(coast.x - coast.lx, coast.z - coast.lz);
        const hv = spawn('hover_car', coast.lx, W.groundAt(coast.lx, coast.lz) + 1.2, coast.lz, hyaw);
        hv.setEngine(true);
        st(2.5);
        const hc = hv.controller;
        const ag = () => hv.pos.y - Math.max(W.groundAt(hv.pos.x, hv.pos.z), W.waterLevelAt(hv.pos.x, hv.pos.z));
        out.hover = { ctl: hv.controllerName, land: r2(ag()), hovering: hc.hovering, handlesWater: !!hc.handlesWater };
        let wet = 0;
        for (let i = 0; i < 400 && wet < 30; i++) {
          hv.setControls({ throttle: 0.6 });
          st(0.05);
          if (W.isWater(hv.pos.x, hv.pos.z)) wet++;
        }
        out.hover.overWater = W.isWater(hv.pos.x, hv.pos.z);
        out.hover.water = r2(ag());
        out.hover.kmh = Math.round(hv.speed * 3.6);
        const jy = hv.pos.y;
        hv.setControls({ throttle: 0.4, lift: 1 });
        st(0.1);
        let peak = 0;
        for (let i = 0; i < 25; i++) { hv.setControls({ throttle: 0.4, lift: 0 }); st(0.05); peak = Math.max(peak, hv.pos.y - jy); }
        out.hover.jump = r2(peak);
        for (let i = 0; i < 60; i++) { hv.setControls({ throttle: 0, brake: 1 }); st(0.05); }
        hv.setEngine(false);
        st(4);
        out.hover.floatOff = r2(hv.pos.y - W.waterLevelAt(hv.pos.x, hv.pos.z));
        out.hover.finite = finite(hv);
      } else out.hover = { skipped: 'no coast' };

      // ---- armed helicopter: rockets + chin gun; police heli: searchlight only --------------
      G.debug.teleport(3500, 1450);
      G.debug.settle();
      const hgy = G.world.groundAt(3460, 1500);
      const ah = spawn('helicopter', 3460, hgy + 0.4, 1500, 0, { armed: true });
      const pol = spawn('police_heli', 3420, G.world.groundAt(3420, 1500) + 0.4, 1500, 0, { armed: true });
      st(1);
      ah.setEngine(true);
      for (let i = 0; i < 90; i++) { ah.setControls({ lift: 0 }); st(0.05); }
      ah.autopilot.hoverAt({ x: 3460, z: 1500 }, 30);
      for (let i = 0; i < 300 && !ah.autopilot.done; i++) st(0.05);
      const tgt = { x: ah.pos.x + Math.sin(ah.yaw) * 120, y: 0, z: ah.pos.z + Math.cos(ah.yaw) * 120 };
      tgt.y = G.world.groundAt(tgt.x, tgt.z);
      const nb = booms.length;
      let fires = 0;
      const onFire = (e) => { if (e && (e.weapon === 'heli_rockets' || e.weapon === 'heli_gun')) fires++; };
      G.events.on('weapon:fire', onFire);
      const rk = ah.weapons[0];
      const gun = ah.weapons[1];
      const rFired = rk.fire(tgt);
      let gShots = 0;
      for (let i = 0; i < 30; i++) { if (gun.fire(tgt)) gShots++; st(0.05); }
      for (let i = 0; i < 30 && booms.length === nb; i++) st(0.05);
      G.events.off('weapon:fire', onFire);
      const rb = booms.slice(nb);
      let rMiss = null;
      for (const b2 of rb) { const m = Math.hypot(b2.x - tgt.x, b2.z - tgt.z); if (rMiss === null || m < rMiss) rMiss = r2(m); }
      out.heli = { armed: ah.controller.armed, weapons: ah.weapons.map((w) => w.id).join(','), alt: r2(ah.pos.y - hgy), rFired, rockets: rb.length, rMiss, ammo: rk.ammo, gShots, fires, police: pol.weapons ? pol.weapons.length : -1, policeArmed: !!pol.controller.armed, finite: finite(ah) };

      // ---- armed jet: missiles + cannon ----------------------------------------------------------
      const jgy = G.world.groundAt(3380, 1380);
      const jet = spawn('jet', 3380, jgy + 1.5, 1380, 0, { armed: true });
      st(1);
      const jw = jet.weapons || [];
      const before = G.vehicleWeapons ? G.vehicleWeapons.count : 0;
      const mOk = jw[0] ? jw[0].fire({ x: 3380, y: jgy + 2, z: 1600 }) : false;
      const inFlight = G.vehicleWeapons ? G.vehicleWeapons.count - before : 0;
      let jg = 0;
      for (let i = 0; i < 10; i++) { if (jw[1] && jw[1].fire({ x: 3380, y: jgy + 2, z: 1600 })) jg++; st(0.05); }
      out.jet = { weapons: jw.map((w) => w.id).join(','), missile: mOk, inFlight, ammo: jw[0] ? jw[0].ammo : -1, gun: jg, finite: finite(jet) };
      st(3);
      out.projLeft = G.vehicleWeapons ? G.vehicleWeapons.count : -1;
    } catch (err) {
      out.errors.push(String(err && err.stack || err));
    }
    G.events.off('explosion', onBoom);
    for (const v of made) {
      try {
        G.vehicles.despawn(v);
      } catch (err) {
        out.errors.push('despawn ' + err);
      }
    }
    G.debug.advance(0.2, { render: false });
    let left = 0;
    for (const v of made) if (G.vehicles.list && G.vehicles.list.indexOf(v) >= 0) left++;
    out.cleanup = { vehicles: left, weaponSets: made.filter((v) => v.weaponSet).length, proj: G.vehicleWeapons ? G.vehicleWeapons.count : -1 };
    G.vehicles.holdOutsidePhysics = hold0;
    G.debug.teleport(home.x, home.z);
    return out;
  });
  h.log('vspecial2 ' + JSON.stringify(r));
  h.assert(r.errors.length === 0, 'no exceptions (' + r.errors.join(' | ') + ')');
  const J = (x) => JSON.stringify(x);
  h.assert(r.tankCtl === 'tank' && r.tankRest && r.tankRest.contacts >= 8 && Math.abs(r.tankRest.pitch) < 0.05 && Math.abs(r.tankRest.bank) < 0.05, 'tank rests level on its suspension (' + J(r.tankRest) + ')');
  h.assert(r.tankKmh > 25 && r.tankRun > 20, 'tank drives (' + r.tankKmh + ' km/h, ' + r.tankRun + ' m)');
  h.assert(r.tankTurn && Math.abs(r.tankTurn.dyaw) > 1 && r.tankTurn.drift < 1.5, 'tank neutral-steers on the spot (' + J(r.tankTurn) + ')');
  h.assert(r.crush && r.crush.count >= 1 && r.crush.roof >= 0.9 && r.crush.flat < 0.8 && r.crush.carFinite, 'tank crushes a car (' + J(r.crush) + ')');
  h.assert(r.fired && r.shell && r.shell.miss < 8, 'cannon shell explodes at the aim point (' + J(r.shell) + ', t ' + r.fireT + ')');
  h.assert(r.reloading > 3, 'cannon reloads (' + r.reloading + ' s)');
  h.assert(r.mg >= 5, 'coax MG fires (' + r.mg + ')');
  h.assert(r.tankHud && r.tankFinite, 'tank HUD + finite');
  h.assert(r.apc && r.apc.seats >= 6 && r.apc.kmh > 25 && r.apc.weapons.indexOf('apc_cannon') >= 0 && r.apc.finite, 'apc drives, 6+ seats, autocannon (' + J(r.apc) + ')');
  const u = r.ufo || {};
  h.assert(u.ctl === 'ufo' && u.hoverY > 10, 'ufo hovers (' + u.hoverY + ' m)');
  h.assert(u.cap >= 2 && u.carUp > 3 && (u.cowUp === null || u.cowUp > 3) && (u.propUp === null || u.propUp > 2), 'tractor beam lifts car / cow / prop (' + J(u) + ')');
  // root cause of the old order-dependent flake: the released kei car sometimes lands on its roof
  // (origin 1.7 m up) or on the cow / prop the beam gathered with it — both are "dropped"
  const carDropped = u.carDown < 1.5 || (u.carRest !== null && u.carRest < 1.0) || (u.carFlipped && u.carDown < 2.4 && u.carVy < 1);
  h.assert(u.held === 0 && carDropped && (u.cowDown === null || u.cowDown < 1.5), 'beam release drops them (' + J({ carDown: u.carDown, carRest: u.carRest, carOn: u.carOn, flipped: u.carFlipped, vy: u.carVy, cowDown: u.cowDown, held: u.held }) + ')');
  h.assert(u.flew > 15 && u.stopKmh < u.kmh, 'ufo flies and damps its inertia (' + u.flew + ' m, ' + u.kmh + ' → ' + u.stopKmh + ' km/h)');
  h.assert(u.ray && u.ray.on > 10 && u.ray.energy < 6, 'death ray fires (' + J(u.ray) + ')');
  h.assert(u.cloaked && u.uncloaked && u.finite, 'cloak toggles');
  const hv = r.hover || {};
  if (!hv.skipped) {
    h.assert(hv.ctl === 'hover_car' && hv.hovering && hv.land > 0.3 && hv.land < 1.4, 'hover car hovers on land (' + hv.land + ' m)');
    h.assert(hv.overWater && hv.water > 0.3 && hv.water < 1.4, 'hover car hovers over water (' + hv.water + ' m, ' + hv.kmh + ' km/h)');
    h.assert(hv.jump > 1.2, 'hover car jumps (' + hv.jump + ' m)');
    h.assert(hv.floatOff > -0.6 && hv.finite, 'hover car floats with the engine off (' + hv.floatOff + ')');
  } else h.log('hover car: ' + hv.skipped);
  const hl = r.heli || {};
  h.assert(hl.armed && hl.weapons === 'heli_rockets,heli_gun', 'armed heli has rockets + gun (' + hl.weapons + ')');
  h.assert(hl.rFired && hl.rockets >= 1 && hl.ammo <= 12, 'armed heli fires rockets (' + J(hl) + ')');
  h.assert(hl.gShots >= 5 && hl.finite, 'armed heli fires its gun (' + hl.gShots + ')');
  h.assert(hl.police === 0 && !hl.policeArmed, 'police heli stays unarmed (' + hl.police + ')');
  const jt = r.jet || {};
  h.assert(jt.weapons === 'jet_missile,jet_gun' && jt.missile && jt.inFlight >= 1 && jt.gun >= 3 && jt.finite, 'armed jet fires missile + gun (' + J(jt) + ')');
  h.assert(r.cleanup && r.cleanup.weaponSets === 0 && r.cleanup.vehicles === 0, 'cleanup (' + J(r.cleanup) + ')');
};
