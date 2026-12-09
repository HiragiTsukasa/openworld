// Special vehicles scenario (module vspecial): boats float level and accelerate, the jetski
// rides; helicopter spins up, climbs, hovers hands-off (drift), autopilot hoverAt, lands; the
// cargo magnet lifts and drops a car; the prop plane takes off from the runway on autopilot and
// climbs; the seaplane takes off from the water; bail-out from a plane in flight; wreck flows
// (heli explosion, jet crash); no NaN anywhere; hud / camera hints present.
// Final wave: the police heli keeps special1 for its controller (the horn button works the
// siren), the jet reaches >= 190 m/s in level flight, `spawn(id, {airborne: true, alt})` holds
// its altitude, a despawned vehicle takes its projectiles with it, `ufoSecretSite()`, apc seats.

export const timeout = 360;

export default async (page, h) => {
  const r = await h.evalG((G) => {
    const out = { errors: [] };
    const st = (d) => G.debug.advance(d, { render: false });
    const hold0 = G.vehicles.holdOutsidePhysics;
    G.vehicles.holdOutsidePhysics = false;
    const home = G.player.pos.clone();
    const made = [];
    const spawn = (id, x, y, z, yaw) => {
      const v = G.vehicles.spawn(id, { pos: { x, y, z }, yaw: yaw || 0 });
      if (v) made.push(v);
      return v;
    };
    const finite = (v) => Number.isFinite(v.pos.x) && Number.isFinite(v.pos.y) && Number.isFinite(v.pos.z) && Number.isFinite(v.velocity.x);
    const waves = (v) => {
      if (G.water) {
        G.water._camX = v.pos.x;
        G.water._camZ = v.pos.z;
        G.water._hasCam = true;
      }
    };
    try {
      // ---- boats ------------------------------------------------------------------------------
      G.debug.teleport(3200, -260);
      G.debug.settle();
      const boats = {};
      for (const id of ['speedboat', 'jetski']) {
        const v = spawn(id, id === 'jetski' ? 3260 : 3230, 0.5, id === 'jetski' ? -230 : -260, Math.PI / 2);
        for (let i = 0; i < 40; i++) { waves(v); st(0.05); }
        const c = v.controller;
        const rest = { pitch: c.f.pitch, bank: c.f.bank, afloat: c.afloat, y: v.pos.y };
        for (let i = 0; i < 160; i++) { v.setControls({ throttle: 1 }); waves(v); st(0.05); }
        boats[id] = { rest, kmh: Math.round(v.speed * 3.6), finite: finite(v), afloat: c.afloat, hud: !!v.hud && Number.isFinite(v.hud.airspeed) };
        v.setControls({ throttle: 0 });
      }
      out.boats = boats;

      // ---- helicopter ---------------------------------------------------------------------------
      G.debug.teleport(3500, 1450);
      G.debug.settle();
      const gy = G.world.groundAt(3500, 1420);
      const heli = spawn('helicopter', 3500, gy + 0.4, 1420, Math.PI / 2);
      st(1);
      const hc = heli.controller;
      heli.setEngine(true);
      for (let i = 0; i < 100; i++) { heli.setControls({ lift: 0 }); st(0.05); } // spool up on the ground
      out.heliRpm = +hc.rpm.toFixed(2);
      out.heliLandedStart = hc.landed;
      for (let i = 0; i < 100; i++) { heli.setControls({ lift: 1 }); st(0.05); }
      out.heliClimb = +(heli.pos.y - gy).toFixed(1);
      for (let i = 0; i < 60; i++) { heli.setControls({ lift: 0 }); st(0.05); }
      const p0 = heli.pos.clone();
      for (let i = 0; i < 200; i++) { heli.setControls({ lift: 0 }); st(0.05); }
      out.heliDrift10 = +heli.pos.distanceTo(p0).toFixed(2);
      // autopilot hoverAt
      heli.autopilot.hoverAt({ x: 3530, z: 1420 }, 14);
      for (let i = 0; i < 400 && !heli.autopilot.done; i++) st(0.05);
      out.apDone = heli.autopilot.done;
      out.apErr = +Math.hypot(heli.pos.x - 3530, heli.pos.z - 1420).toFixed(1);
      // magnet: a car below
      const car = spawn('sedan', 3530, gy + 0.6, 1420, 0);
      st(1);
      heli.autopilot.hoverAt({ x: car.pos.x, z: car.pos.z }, car.height + 5);
      for (let i = 0; i < 160; i++) st(0.05);
      out.magAttach = hc.magnet.attach();
      const cy0 = car.pos.y;
      heli.autopilot.hoverAt({ x: 3560, z: 1420 }, 24);
      for (let i = 0; i < 200; i++) st(0.05);
      out.magLift = +(car.pos.y - cy0).toFixed(1);
      hc.magnet.release();
      out.magReleased = !hc.magnet.attached;
      for (let i = 0; i < 80; i++) st(0.05);
      out.carDown = +(car.pos.y - G.world.groundAt(car.pos.x, car.pos.z)).toFixed(1);
      // land
      heli.autopilot.stop();
      let t = 0;
      for (; t < 40 && !hc.landed; t += 0.05) { heli.setControls({ lift: -1 }); st(0.05); }
      heli.setControls({ lift: 0 });
      out.heliLandT = +t.toFixed(1);
      out.heliLanded = hc.landed;
      out.heliHealth = +(heli.health / heli.maxHealth).toFixed(2);
      out.heliHud = heli.hud && Number.isFinite(heli.hud.rotorRpm) && Number.isFinite(heli.hud.altitude);
      out.heliHints = !!heli.cameraHints;

      // ---- prop plane: autopilot take-off from the runway, climb ---------------------------------
      const pg = G.world.groundAt(3200, 1420);
      G.debug.teleport(3200, 1450);
      G.debug.settle();
      const plane = spawn('prop_plane', 3200, pg + 0.6, 1420, Math.PI / 2);
      st(2.5);
      const pc = plane.controller;
      out.planeRest = { contacts: pc.nContact, pitch: +pc.f.pitch.toFixed(3) };
      plane.autopilot.flyTo({ x: 7000, z: 1200 }, 150, 50);
      for (let i = 0; i < 700; i++) st(0.05);
      out.planeAgl = Math.round(pc.agl);
      out.planeKmh = Math.round(pc.Va * 3.6);
      out.planeOk = !plane.wrecked && finite(plane);
      out.takeoffDist = Math.round(pc.takeoffDist || 0);
      // bail-out: the player steps out of the flying plane
      plane.autopilot.stop();
      G.debug.enterVehicle(plane);
      st(0.3);
      const inPlane = G.player.vehicle === plane;
      G.player.exitVehicle();
      const py0 = G.player.pos.y;
      for (let i = 0; i < 20; i++) st(0.05);
      out.bail = { inPlane, out: G.player.vehicle === null, falling: G.player.pos.y < py0 - 0.5, state: G.player.state, planeFinite: finite(plane) };
      if (G.player.state === 'parachute' || G.player.state === 'ragdoll' || G.player.state === 'foot') G.player.setState('foot');

      // ---- seaplane water take-off ------------------------------------------------------------------
      G.debug.teleport(3200, -300);
      G.debug.settle();
      const sea = spawn('seaplane', 3150, 0.6, -420, Math.PI / 2 + 0.4);
      for (let i = 0; i < 40; i++) { waves(sea); st(0.05); }
      const sc = sea.controller;
      out.seaRest = { onWater: sc.onWater, pitch: +sc.f.pitch.toFixed(3), bank: +sc.f.bank.toFixed(3) };
      sea.autopilot.flyTo({ x: 5000, z: -2000 }, 120, 45);
      let seaT = 0;
      for (; seaT < 60 && !(sc.airborne && sc.agl > 5); seaT += 0.05) { waves(sea); st(0.05); }
      out.seaTakeoffT = +seaT.toFixed(1);
      out.seaAir = sc.airborne && !sea.wrecked;

      // ---- wreck flows ------------------------------------------------------------------------------
      heli.explode({ type: 'smoke' });
      for (let i = 0; i < 40; i++) st(0.05);
      out.heliWreck = heli.wrecked && finite(heli);
      G.debug.teleport(3600, 1450);
      G.debug.settle();
      const jet = spawn('jet', 3600, pg + 25, 1420, Math.PI / 2);
      jet.setEngine(true);
      jet.body.setLinvel({ x: 60, y: -45, z: 0 }, true);
      for (let i = 0; i < 60; i++) st(0.05);
      out.jetCrash = jet.wrecked;
      out.jetFinite = finite(jet);
      out.allFinite = made.every((v) => !v.body || finite(v));
    } catch (err) {
      out.errors.push(String(err && err.stack ? err.stack : err));
    }
    for (const v of made) {
      try {
        if (G.player.vehicle === v) G.player.exitVehicle({ instant: true });
        G.vehicles.despawn(v);
      } catch (err) {
        out.errors.push('despawn ' + err);
      }
    }
    G.vehicles.holdOutsidePhysics = hold0;
    G.debug.teleport(home.x, home.z);
    return out;
  });
  h.log('vspecial ' + JSON.stringify(r));
  h.assert(r.errors.length === 0, 'no exceptions (' + r.errors.join(' | ') + ')');
  for (const id of ['speedboat', 'jetski']) {
    const b = r.boats && r.boats[id];
    h.assert(!!b && b.rest.afloat && Math.abs(b.rest.pitch) < 0.1 && Math.abs(b.rest.bank) < 0.1, id + ' floats level at rest (' + JSON.stringify(b && b.rest) + ')');
    h.assert(!!b && b.kmh > 35 && b.finite && b.hud, id + ' accelerates (' + (b && b.kmh) + ' km/h)');
  }
  h.assert(r.heliRpm > 0.9 && r.heliLandedStart, 'heli rotor spins up on the ground (' + r.heliRpm + ')');
  h.assert(r.heliClimb > 15, 'heli climbs on the collective (' + r.heliClimb + ' m)');
  h.assert(r.heliDrift10 < 1.5, 'heli hands-off hover drift < 1.5 m / 10 s (' + r.heliDrift10 + ')');
  h.assert(r.apDone && r.apErr < 4, 'autopilot hoverAt reaches the point (' + r.apErr + ' m)');
  h.assert(r.magAttach && r.magLift > 3 && r.magReleased && r.carDown < 1.5, 'magnet lifts / drops a car (' + [r.magAttach, r.magLift, r.carDown] + ')');
  h.assert(r.heliLanded && r.heliHealth > 0.5, 'heli lands (' + r.heliLandT + ' s, health ' + r.heliHealth + ')');
  h.assert(r.heliHud && r.heliHints, 'heli hud + camera hints');
  h.assert(r.planeRest && r.planeRest.contacts >= 3 && Math.abs(r.planeRest.pitch) < 0.06, 'plane rests on its gear (' + JSON.stringify(r.planeRest) + ')');
  h.assert(r.planeOk && r.planeAgl > 20, 'plane takes off from the runway and climbs (' + r.planeAgl + ' m, ' + r.planeKmh + ' km/h, roll ' + r.takeoffDist + ' m)');
  h.assert(r.bail && r.bail.inPlane && r.bail.out && r.bail.falling && r.bail.planeFinite, 'bail-out from a plane in flight (' + JSON.stringify(r.bail) + ')');
  h.assert(r.seaRest && r.seaRest.onWater && Math.abs(r.seaRest.pitch) < 0.1, 'seaplane floats (' + JSON.stringify(r.seaRest) + ')');
  h.assert(r.seaAir, 'seaplane water take-off (' + r.seaTakeoffT + ' s)');
  h.assert(r.heliWreck, 'heli explosion → wreck');
  h.assert(r.jetCrash && r.jetFinite, 'jet crash → wreck');
  h.assert(r.allFinite, 'no NaN positions');

  // ---- final wave ---------------------------------------------------------------------------------
  const f = await h.evalG((G) => {
    const out = { errors: [] };
    const st = (d) => G.debug.advance(d, { render: false });
    const V = G.vehicles;
    const hold0 = V.holdOutsidePhysics;
    V.holdOutsidePhysics = false;
    const home = G.player.pos.clone();
    const made = [];
    const press = (name) => {
      G.input.simulate({ buttons: { [name]: true } });
      st(0.15);
      G.input.simulate({});
      st(0.15);
    };
    try {
      // ---- police heli: special1 stays with the controller, the horn button works the siren ----
      G.debug.teleport(3500, 1450);
      G.debug.settle();
      const gy = G.world.groundAt(3500, 1420);
      const ph = V.spawn('police_heli', { pos: { x: 3500, y: gy + 0.4, z: 1420 }, yaw: Math.PI / 2 });
      made.push(ph);
      st(1);
      G.player.enterVehicle(ph, 0, { instant: true });
      st(0.3);
      out.siren = { driver: ph.driver === G.player, owns: !!ph.controller.ownsSpecial1, flag: !!(ph.def.flags && ph.def.flags.siren) };
      press('special1');
      out.siren.afterS1 = ph.sirenOn;
      press('special1');
      out.siren.afterS1b = ph.sirenOn;
      press('horn');
      out.siren.afterHorn = ph.sirenOn;
      out.siren.honk = ph.hornOn;
      out.siren.sound = ph.sirenSound || '';
      press('horn');
      out.siren.off = ph.sirenOn;
      G.input.simulate(null);
      G.player.exitVehicle({ instant: true });
      st(0.3);
      // a police car keeps the siren on special1
      const pc = V.spawn('police', { pos: { x: 3500, y: gy + 0.4, z: 1395 }, yaw: Math.PI / 2 });
      made.push(pc);
      st(1);
      G.player.enterVehicle(pc, 0, { instant: true });
      st(0.3);
      press('special1');
      out.siren.car = pc.sirenOn;
      out.siren.carSound = pc.sirenSound || '';
      pc.siren(false);
      G.input.simulate(null);
      G.player.exitVehicle({ instant: true });
      st(0.3);

      // ---- a despawned vehicle takes its in-flight projectiles with it -------------------------
      {
        const W = G.vehicleWeapons;
        const a = V.spawn('tank', { pos: { x: 3460, y: gy + 0.6, z: 1420 } });
        const b = V.spawn('apc', { pos: { x: 3440, y: gy + 0.6, z: 1420 } });
        made.push(a, b);
        st(0.5);
        const n0 = W.count;
        const up = { x: 0.02, y: 1, z: 0.01 };
        for (let i = 0; i < 3; i++) W.launch('missile', a, { x: a.pos.x + i, y: a.pos.y + 30, z: a.pos.z }, up, {});
        const keep = W.launch('missile', b, { x: b.pos.x, y: b.pos.y + 30, z: b.pos.z }, up, { target: a });
        st(0.1);
        const n1 = W.count - n0;
        V.despawn(a);
        st(0.05);
        out.proj = { fired: n1, left: W.count - n0, mine: W.active().filter((q) => q.owner === a).length, other: !!keep && keep.active && keep.owner === b, target: keep ? keep.target === null : false };
        V.despawn(b);
        st(0.05);
        out.proj.end = W.count - n0;
      }

      // ---- apc: six seats in the def, none appended per spawn ----------------------------------
      {
        const def = V.defs.apc;
        const a = V.spawn('apc', { pos: { x: 3460, y: gy + 0.6, z: 1440 } });
        const b = V.spawn('apc', { pos: { x: 3440, y: gy + 0.6, z: 1440 } });
        made.push(a, b);
        st(0.3);
        const key = (q) => [q.x, q.y, q.z].map((n) => n.toFixed(2)).join(',');
        const keys = def.seats.map(key);
        out.apc = { def: def.seats.length, distinct: new Set(keys).size, a: a.seats.length, b: b.seats.length, model: a.model.seats ? a.model.seats.length : -1, drivers: def.seats.filter((q) => q.role === 'driver').length };
        V.despawn(a);
        V.despawn(b);
      }

      // ---- ufoSecretSite(): the field by the first farm (by id) --------------------------------
      {
        const farms = (G.world.pois || []).filter((q) => q && q.type === 'farm');
        farms.sort((x, y) => String(x.id).localeCompare(String(y.id)));
        const farm = farms[0] || null;
        const s1 = V.ufoSecretSite();
        const s2 = V.ufoSecretSite();
        out.site = { has: !!s1, farm: !!farm, d: s1 && farm ? +Math.hypot(s1.x - farm.x, s1.z - farm.z).toFixed(0) : -1, poi: s1 && farm ? s1.poi === farm.id : false, id: s1 ? s1.id : '', same: !!s1 && !!s2 && s1.x === s2.x && s1.z === s2.z, y: s1 ? Number.isFinite(s1.y) : false };
      }

      // ---- airborne spawn: holds its altitude hands-off for 5 s ------------------------------------
      {
        G.debug.teleport(2400, 900);
        G.debug.settle();
        out.air = {};
        const cases = [['helicopter', 90], ['police_heli', 120], ['prop_plane', 220], ['jet', 420]];
        for (let i = 0; i < cases.length; i++) {
          const id = cases[i][0];
          const x = 2400 + i * 60;
          const v = V.spawn(id, { pos: { x, z: 900 }, yaw: Math.PI / 2, airborne: true, alt: cases[i][1] });
          made.push(v);
          const g = Math.max(0, G.world.groundAt(x, 900));
          const y0 = v.pos.y;
          const s0 = v.speed;
          let lo = 0;
          let hi = 0;
          for (let k = 0; k < 50; k++) {
            st(0.1);
            lo = Math.min(lo, v.pos.y - y0);
            hi = Math.max(hi, v.pos.y - y0);
          }
          const c = v.controller;
          out.air[id] = { alt: +(y0 - g).toFixed(0), lo: +lo.toFixed(1), hi: +hi.toFixed(1), s0: +s0.toFixed(0), s: +v.speed.toFixed(0), engine: v.engineOn, rpm: c.rpm !== undefined ? +c.rpm.toFixed(2) : -1, gear: c.gearPos !== undefined ? c.gearPos : -1, hp: +(v.health / v.maxHealth).toFixed(2), finite: Number.isFinite(v.pos.y) };
          V.despawn(v);
        }
        // not an aircraft: `airborne` is ignored
        const car = V.spawn('sedan', { pos: { x: 2400, z: 860 }, airborne: true, alt: 100 });
        made.push(car);
        out.air.car = +(car.pos.y - G.world.groundAt(2400, 860)).toFixed(1);
        V.despawn(car);
      }

      // ---- jet: level top speed (dry and with the afterburner) -----------------------------------
      {
        const v = V.spawn('jet', { pos: { x: -6200, z: -6200 }, yaw: Math.PI / 4, airborne: true, alt: 1500, speed: 172 }); // the long diagonal
        made.push(v);
        G.player.teleport(v.pos.x + 4, v.pos.y, v.pos.z, 0);
        G.player.enterVehicle(v, 0, { instant: true });
        const y0 = v.pos.y;
        const fly = (secs, boost) => {
          G.input.simulate(boost ? { throttle: 1, buttons: { special2: true } } : { throttle: 1 });
          let top = 0;
          let vy = 0;
          for (let i = 0; i < secs * 2; i++) {
            st(0.5);
            top = Math.max(top, v.speed);
            if (i >= secs * 2 - 6) vy = Math.max(vy, Math.abs(v.velocity.y));
          }
          return { top, vy };
        };
        const dry = fly(30, false);
        const dryAlt = v.pos.y - y0;
        const wet = fly(22, true);
        const q = v.quat;
        const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
        out.jet = { dry: +dry.top.toFixed(1), dryVy: +dry.vy.toFixed(1), dryAlt: +dryAlt.toFixed(0), wet: +wet.top.toFixed(1), wetVy: +wet.vy.toFixed(1), alt: +(v.pos.y - y0).toFixed(0), upY: +upY.toFixed(3), def: +(v.def.maxSpeed).toFixed(1), x: Math.round(v.pos.x), z: Math.round(v.pos.z), driver: v.driver === G.player, hp: +(v.health / v.maxHealth).toFixed(2) };
        G.input.simulate(null);
        G.player.exitVehicle({ instant: true });
        V.despawn(v);
      }
    } catch (err) {
      out.errors.push(String(err && err.stack ? err.stack : err).slice(0, 500));
    }
    G.input.simulate(null);
    if (G.player.vehicle) G.player.exitVehicle({ instant: true });
    for (const v of made) {
      try {
        if (V.list.includes(v)) V.despawn(v);
      } catch (_) {
        /* gone */
      }
    }
    V.holdOutsidePhysics = hold0;
    G.debug.teleport(home.x, home.z);
    return out;
  });
  h.log('vspecial final ' + JSON.stringify(f));
  h.assert(f.errors.length === 0, 'final wave: no exceptions (' + f.errors.join(' | ') + ')');
  const sr = f.siren || {};
  h.assert(sr.driver && sr.owns && sr.flag && sr.afterS1 === false && sr.afterS1b === false, 'police heli: special1 does not toggle the siren (' + JSON.stringify(sr) + ')');
  h.assert(sr.afterHorn === true && sr.honk === false && sr.off === false, 'police heli: the horn button works the siren (' + JSON.stringify(sr) + ')');
  h.assert(sr.car === true && sr.carSound === 'siren_police', 'police car: siren on special1 with its own sound (' + JSON.stringify(sr) + ')');
  h.assert(f.proj && f.proj.fired === 4 && f.proj.left === 1 && f.proj.mine === 0 && f.proj.other && f.proj.target && f.proj.end === 0, "a despawned vehicle's projectiles are removed (" + JSON.stringify(f.proj) + ')');
  h.assert(f.apc && f.apc.def === 6 && f.apc.distinct === 6 && f.apc.a === 6 && f.apc.b === 6 && f.apc.drivers === 1, 'apc: 6 distinct seats from the def (' + JSON.stringify(f.apc) + ')');
  h.assert(f.site && f.site.has && f.site.farm && f.site.poi && f.site.d >= 60 && f.site.d <= 220 && f.site.same && f.site.y && f.site.id === 'ufo_site', 'ufoSecretSite() is the field by the first farm (' + JSON.stringify(f.site) + ')');
  for (const id of ['helicopter', 'police_heli', 'prop_plane', 'jet']) {
    const a = f.air && f.air[id];
    h.assert(!!a && a.finite && a.engine && a.lo > -6 && a.hi < 6 && a.hp > 0.99 && a.alt > 60, id + ' airborne spawn holds its altitude for 5 s (' + JSON.stringify(a) + ')');
    if (a && (id === 'prop_plane' || id === 'jet')) h.assert(a.s0 > 30 && a.s > a.s0 * 0.9, id + ' airborne spawn keeps its speed (' + a.s0 + ' → ' + a.s + ' m/s)');
    if (a && (id === 'helicopter' || id === 'police_heli')) h.assert(a.rpm > 0.9, id + ' airborne spawn: rotor at speed (' + a.rpm + ')');
  }
  h.assert(f.air && f.air.jet && f.air.jet.gear === 0, 'jet airborne spawn: gear up');
  h.assert(f.air && Math.abs(f.air.car) < 3, 'airborne is ignored for ground vehicles (' + (f.air && f.air.car) + ' m)');
  const j = f.jet || {};
  // dry thrust tops out at the controller's vcap (190 m/s, approached asymptotically); the def's
  // 780 km/h (216.7 m/s) is the afterburner top speed
  h.assert(j.driver && j.wet >= 190 && j.wet >= j.def * 0.93 && j.wet <= j.def * 1.03 && j.wetVy < 6 && j.upY > 0.97 && j.hp > 0.99 && Math.abs(j.alt) < 150, 'jet top speed >= 190 m/s in level flight, close to the def (' + JSON.stringify(j) + ')');
  h.assert(j.dry >= 178 && j.dry <= 191 && j.dryVy < 6 && Math.abs(j.dryAlt) < 100, 'jet dry top speed, level and stable (' + JSON.stringify(j) + ')');
};
