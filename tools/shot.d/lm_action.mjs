// Landmark action viewer: node tools/shot.mjs --script tools/shot.d/lm_action.mjs --q high --time 12
//   env LM_OUT=/abs/dir LM_ACT=crash,shutter,pump,night (default all) LM_HOUR=13
// crash   — drives a sedan through the convenience-store glass front (shots before / after)
// shutter — walks the player up to a mod-garage bay, shutter rolls up
// pump    — blows up a gas-station pump
// ramp    — drives a sedan up the ramp of the nearest parking deck (not in the default set)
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

  if (acts.includes('ramp')) {
    // largest parking lot (has a deck): drive a car up the ramp
    const info = await h.evalG((G, hr) => {
      G.debug.camRelease();
      if (hr !== null) G.sky.setHour(hr);
      let best = null;
      for (const rec of G.landmarks.list) {
        if (rec.type !== 'parking' || rec.w * rec.d < 1100 || Math.min(rec.w, rec.d) < 22) continue;
        const dd = Math.hypot(rec.cx, rec.cz);
        if (!best || dd < best.dd) best = { rec, dd };
      }
      if (!best) return { error: 'no deck parking' };
      const rec = best.rec;
      const fx = Math.sin(rec.yaw);
      const fz = Math.cos(rec.yaw);
      G.debug.teleport(rec.cx + fx * (rec.d * 0.5 + 6), rec.cz + fz * (rec.d * 0.5 + 6));
      for (let i = 0; i < 8; i++) {
        G.debug.settle(30000);
        if (G.landmarks.get(rec.poi.id).lod === 0) break;
        G.debug.advance(0.5, { render: false });
      }
      return { id: rec.poi.id, cx: rec.cx, cz: rec.cz, y: rec.y, yaw: rec.yaw, w: rec.w, d: rec.d, deck: (G.landmarks.spots(rec.poi.id).deck || []).length };
    }, hour);
    console.log('ramp setup ' + JSON.stringify(info));
    if (!info.error) {
      const c = Math.cos(info.yaw);
      const s = Math.sin(info.yaw);
      const W = (lx, lz) => [info.cx + lx * c + lz * s, info.cz - lx * s + lz * c];
      const hw = info.w * 0.5;
      const hd = info.d * 0.5;
      const lx0 = hw - 6.8;
      const L = Math.min(14, lx0 - (-hw + 5.3));
      const rb = lx0 - L;
      const zm = hd - 4.3;
      const cam1 = W(rb - 10, hd + 9);
      const tgt = W(lx0 - 4, hd - 6);
      await h.evalG((G, a) => G.debug.cam(a.c[0], a.y + 7, a.c[1], a.t[0], a.y + 2, a.t[1]), { c: cam1, t: tgt, y: info.y });
      await h.advance(0.5);
      await shot('ramp_view');
      const start = W(rb - 6, zm);
      const r = await h.evalG(
        (G, a) => {
          const car = G.vehicles.spawn('sedan', { pos: { x: a.p[0], z: a.p[1] }, yaw: a.yaw, engineOn: true });
          if (!car) return { error: 'no car' };
          G.player.enterVehicle(car, 0, { instant: true });
          G.debug.advance(0.5, { render: false });
          const y0 = car.pos.y;
          let maxY = y0;
          const trace = [];
          for (let i = 0; i < 16; i++) {
            G.input.simulate({ throttle: car.speed !== undefined && Math.abs(car.speed) > 9 ? 0.2 : 1 });
            G.debug.advance(0.5, { render: false });
            maxY = Math.max(maxY, car.pos.y);
            trace.push(+(car.pos.y - y0).toFixed(2));
            if (car.pos.y - y0 > 3.6) break;
          }
          G.input.simulate({ brake: 1 });
          G.debug.advance(1.0, { render: false });
          G.input.simulate(null);
          return { rise: +(car.pos.y - y0).toFixed(2), maxRise: +(maxY - y0).toFixed(2), trace, pos: [car.pos.x, car.pos.y, car.pos.z], errors: G.debug.errors.length };
        },
        { p: start, yaw: info.yaw + Math.PI / 2 }
      );
      console.log('ramp drive ' + JSON.stringify(r));
      if (r.pos) {
        const cam2 = W(lx0 - 12, hd - 16);
        await h.evalG((G, a) => G.debug.cam(a.c[0], a.y, a.c[1], a.p[0], a.p[1], a.p[2]), { c: cam2, y: r.pos[1] + 5, p: r.pos });
        await h.advance(0.4);
        await shot('ramp_top');
        await h.evalG((G) => {
          const v = G.player.vehicle;
          if (v) {
            G.player.exitVehicle({ instant: true });
            G.vehicles.despawn(v);
          }
          G.debug.camRelease();
        });
      }
    }
  }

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
