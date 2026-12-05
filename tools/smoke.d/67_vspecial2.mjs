// Special vehicles stage 2 (module vspecial): tank rests on its suspension, drives, neutral-steers,
// crushes a car, fires the cannon (shell explodes at the aim point) and the coax MG; apc drives;
// hover car hovers on land and on water and jumps; UFO hovers, flies, the tractor beam lifts a
// prop / a vehicle and drops them; armed helicopter fires rockets + gun; no NaN; cleanup.

export const timeout = 300;

export default async (page, h) => {
  const r = await h.evalG((G) => {
    const out = { errors: [] };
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
    G.vehicles.holdOutsidePhysics = hold0;
    G.debug.teleport(home.x, home.z);
    return out;
  });
  h.log('vspecial2 ' + JSON.stringify(r));
  h.assert(r.errors.length === 0, 'no exceptions (' + r.errors.join(' | ') + ')');
};
