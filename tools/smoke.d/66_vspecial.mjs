// Special vehicles scenario (module vspecial): boats float level and accelerate, the jetski
// rides; helicopter spins up, climbs, hovers hands-off (drift), autopilot hoverAt, lands; the
// cargo magnet lifts and drops a car; the prop plane takes off from the runway on autopilot and
// climbs; the seaplane takes off from the water; bail-out from a plane in flight; wreck flows
// (heli explosion, jet crash); no NaN anywhere; hud / camera hints present.

export const timeout = 300;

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
};
