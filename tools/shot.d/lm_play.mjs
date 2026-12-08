// Landmark gameplay-camera viewer (no debug camera): the real chase camera indoors.
//   node tools/shot.mjs --script tools/shot.d/lm_play.mjs --q high --time 14
//   env LM_TYPE=convenience_store[,type...] LM_OUT=/abs/dir LM_IN=3.5 (metres inside the door) LM_HOUR=22
// Walks the player in through the door with simulated input, then saves <out>/<type>_play.png
// (at the walk-in point) and <out>/<type>_counter.png (standing at the counter spot).
import path from 'node:path';

export default async (page, h) => {
  const out = process.env.LM_OUT || '/tmp';
  await h.evalG((G) => {
    G.landmarks.spawnVehicles = true;
    G.landmarks.spawnClerks = true;
    G.landmarks.spawnCustomers = true;
  });
  for (const type of (process.env.LM_TYPE || 'convenience_store').split(',')) {
    const info = await h.evalG(
      (G, a) => {
        const poi = G.world.poisOfType(a.type).slice().sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
        if (!poi) return null;
        if (a.hour !== null) G.sky.setHour(a.hour);
        G.debug.camRelease();
        const d0 = G.landmarks.spots(poi.id).door;
        if (!d0 || !d0[0]) return null;
        G.debug.teleport(d0[0].x, d0[0].z);
        G.debug.settle(30000);
        const s = G.landmarks.spots(poi.id);
        const d = s.door[0];
        const P = G.player;
        P.teleport(d.x, NaN, d.z, d.yaw);
        if (G.cameraRig && 'yaw' in G.cameraRig) G.cameraRig.yaw = d.yaw;
        G.debug.advance(0.3, { render: false });
        // walk in: push the move stick "forward" (camera relative) for a few seconds
        const want = a.inside;
        let t = 0;
        for (; t < 240; t++) {
          const dx = P.pos.x - d.x;
          const dz = P.pos.z - d.z;
          const along = dx * Math.sin(d.yaw) + dz * Math.cos(d.yaw);
          if (along >= want) break;
          G.input.simulate({ move: { x: 0, y: 1 } });
          G.debug.advance(1 / 30, { render: false });
        }
        G.input.simulate(null);
        G.debug.advance(0.8, { render: false });
        return { id: poi.id, door: d, counter: s.counter && s.counter[0], ticks: t, pos: [P.pos.x, P.pos.y, P.pos.z], indoors: G.interiors.current ? G.interiors.current.name : null, doors: G.landmarks.doorState(poi.id) };
      },
      { type, inside: Number(process.env.LM_IN || 3.5), hour: process.env.LM_HOUR ? Number(process.env.LM_HOUR) : null }
    );
    console.log(type + ' ' + JSON.stringify(info));
    if (!info) continue;
    await h.advance(0.4);
    await h.shot(path.join(out, type + '_play.png'));
    if (info.counter) {
      await h.evalG((G, c) => {
        G.player.teleport(c.x, NaN, c.z, c.yaw);
        if (G.cameraRig && 'yaw' in G.cameraRig) G.cameraRig.yaw = c.yaw;
        G.debug.advance(1.0, { render: false });
      }, info.counter);
      await h.advance(0.4);
      await h.shot(path.join(out, type + '_counter.png'));
      const st = await h.evalG((G) => ({ label: G.input.actionLabel || (G.interaction && G.interaction.current && G.interaction.current.label) || null, shop: [...G.entities.byType('shop')].length, errors: G.debug.errors.length }));
      console.log(type + ' counter ' + JSON.stringify(st));
    }
  }
};
