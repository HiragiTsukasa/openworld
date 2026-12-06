// Landmark action viewer: node tools/shot.mjs --script tools/shot.d/lm_action.mjs --q high --time 12
//   env LM_OUT=/abs/dir LM_ACT=crash,shutter,pump,night (default all) LM_HOUR=13
// crash   — drives a sedan through the convenience-store glass front (shots before / after)
// shutter — walks the player up to a mod-garage bay, shutter rolls up
// pump    — blows up a gas-station pump
import path from 'node:path';

export default async (page, h) => {
  const out = process.env.LM_OUT || '/tmp';
  const acts = (process.env.LM_ACT || 'crash,shutter,pump').split(',');
  const hour = process.env.LM_HOUR ? Number(process.env.LM_HOUR) : null;
  const shot = async (name) => {
    const file = path.join(out, `act_${name}.png`);
    await h.shot(file);
    console.log('shot ' + file);
  };
  const setup = async (type, hr) =>
    h.evalG(
      (G, a) => {
        G.debug.camRelease();
        if (a.hr !== null) G.sky.setHour(a.hr);
        const pois = G.world.poisOfType(a.type).slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z));
        const poi = pois[0];
        if (!poi) return { error: 'no ' + a.type };
        const rec = G.landmarks.get(poi.id);
        const b = rec.bounds;
        const fx = Math.sin(b.yaw);
        const fz = Math.cos(b.yaw);
        G.debug.teleport(b.cx + fx * (b.d * 0.5 + 8), b.cz + fz * (b.d * 0.5 + 8));
        let r2 = rec;
        for (let i = 0; i < 8; i++) {
          G.debug.settle(30000);
          r2 = G.landmarks.get(poi.id);
          if (r2.lod === 0) break;
          G.debug.advance(0.5, { render: false });
        }
        return { poi: { id: poi.id, name: poi.name, x: poi.x, y: poi.y, z: poi.z }, bounds: b, spots: r2.spots, lod: r2.lod };
      },
      { type, hr }
    );

  if (acts.includes('crash')) {
    const info = await setup('convenience_store', hour);
    if (info.error) console.log(info.error);
    else {
      const door = info.spots.door[0];
      const lx = Math.sin(door.yaw);
      const lz = Math.cos(door.yaw);
      // camera: beside the door, looking along the front
      const rx = Math.cos(door.yaw);
      const rz = -Math.sin(door.yaw);
      const r = await h.evalG(
        (G, a) => {
          const d = a.door;
          const car = G.vehicles.spawn('sedan', { pos: { x: d.x - a.lx * 16, z: d.z - a.lz * 16 }, yaw: d.yaw, engineOn: true });
          if (!car) return { error: 'no car' };
          G.player.enterVehicle(car, 0, { instant: true });
          G.input.simulate({ throttle: 1 });
          const kick = { x: a.lx * 9, y: 0, z: a.lz * 9 };
          if (car.body) car.body.setLinvel(kick, true);
          G.debug.cam(d.x + a.rx * 9 - a.lx * 4, d.y + 2.2, d.z + a.rz * 9 - a.lz * 4, d.x, d.y + 1.0, d.z);
          G.debug.advance(0.6);
          return { carPos: car.pos ? [car.pos.x.toFixed(1), car.pos.z.toFixed(1)] : null, panes: G.landmarks.panes(a.id).length, broken0: G.landmarks.stats().broken };
        },
        { door, lx, lz, rx, rz, id: info.poi.id }
      );
      console.log('crash setup ' + JSON.stringify(r));
      await h.advance(0.3);
      await shot('crash_before');
      const r2 = await h.evalG(
        (G, a) => {
          const car = G.player.vehicle;
          for (let i = 0; i < 10; i++) {
            if (car && car.body) {
              const v = car.body.linvel();
              const sp = Math.hypot(v.x, v.z);
              if (sp < 8) car.body.setLinvel({ x: a.lx * 10, y: v.y, z: a.lz * 10 }, true);
            }
            G.debug.advance(0.25);
          }
          G.input.simulate(null);
          const ps = G.landmarks.panes(a.id);
          return { carPos: car && car.pos ? [car.pos.x.toFixed(1), car.pos.z.toFixed(1)] : null, broken: ps.filter((p) => p.broken).length, panes: ps.length, doors: G.landmarks.doorState(a.id), stats: G.landmarks.stats(), indoors: G.interiors.current ? G.interiors.current.name : null, errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
        },
        { lx, lz, id: info.poi.id }
      );
      console.log('crash result ' + JSON.stringify(r2));
      await h.advance(0.3);
      await shot('crash_after');
      // interior view of the damage
      await h.evalG((G, a) => {
        const d = a.door;
        G.debug.cam(d.x + a.lx * 7 + a.rx * 2, d.y + 1.7, d.z + a.lz * 7 + a.rz * 2, d.x - a.lx * 3, d.y + 0.8, d.z - a.lz * 3);
        G.debug.advance(0.1);
      }, { door, lx, lz, rx, rz });
      await h.advance(0.2);
      await shot('crash_inside');
    }
  }

  if (acts.includes('shutter')) {
    const info = await setup('mod_garage', hour);
    if (info.error) console.log(info.error);
    else {
      const bay = info.spots.bay && info.spots.bay[0];
      const b = info.bounds;
      const fx = Math.sin(b.yaw);
      const fz = Math.cos(b.yaw);
      const r = await h.evalG(
        (G, a) => {
          const s0 = G.landmarks.shutterState(a.id);
          const bay = a.bay;
          // stand 3 m in front of the bay (towards the street), look at it
          G.debug.teleport(bay.x + a.fx * 3.5, bay.z + a.fz * 3.5);
          G.debug.cam(bay.x + a.fx * 11 + 4 * a.fz, a.y + 2.4, bay.z + a.fz * 11 - 4 * a.fx, bay.x, a.y + 1.8, bay.z);
          G.debug.advance(0.1);
          return { before: s0.map((s) => +s.open.toFixed(2)) };
        },
        { id: info.poi.id, bay, fx, fz, y: b.y }
      );
      console.log('shutter before ' + JSON.stringify(r));
      await shot('shutter_closed');
      const r2 = await h.evalG(
        (G, a) => {
          G.debug.advance(2.5);
          return { after: G.landmarks.shutterState(a.id).map((s) => +s.open.toFixed(2)), errors: G.debug.errors.length };
        },
        { id: info.poi.id }
      );
      console.log('shutter after ' + JSON.stringify(r2));
      await h.advance(0.2);
      await shot('shutter_open');
    }
  }

  if (acts.includes('pump')) {
    const info = await setup('gas_station', hour);
    if (info.error) console.log(info.error);
    else {
      const pump = info.spots.pump && info.spots.pump[0];
      const b = info.bounds;
      const fx = Math.sin(b.yaw);
      const fz = Math.cos(b.yaw);
      const r = await h.evalG(
        (G, a) => {
          const p = a.pump;
          G.debug.teleport(p.x + a.fx * 9, p.z + a.fz * 9);
          G.debug.cam(p.x + a.fx * 10 + 5 * a.fz, a.y + 2.6, p.z + a.fz * 10 - 5 * a.fx, p.x, a.y + 1.4, p.z);
          G.debug.advance(0.1);
          return { pumps: G.landmarks.pumps(a.id).length };
        },
        { id: info.poi.id, pump, fx, fz, y: b.y }
      );
      console.log('pump before ' + JSON.stringify(r));
      await shot('pump_before');
      const r2 = await h.evalG(
        (G, a) => {
          const ok = G.landmarks.explodePump(a.id, 0);
          G.debug.advance(0.35);
          return { ok, pumps: G.landmarks.pumps(a.id).map((p) => !!p.broken), stats: G.landmarks.stats(), errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5) };
        },
        { id: info.poi.id }
      );
      console.log('pump after ' + JSON.stringify(r2));
      await h.advance(0.05);
      await shot('pump_boom');
      await h.advance(2.5);
      await shot('pump_after');
    }
  }
  const after = await h.evalG((G) => ({ errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5), stats: G.debug.stats() }));
  console.log(JSON.stringify(after));
};
