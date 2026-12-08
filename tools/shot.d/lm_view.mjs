// Landmark viewer: node tools/shot.mjs --script tools/shot.d/lm_view.mjs [--q high] [--time 12]
//   env LM_TYPE=convenience_store[,type...] LM_IDX=0 LM_VIEW=ext|int|door|top|front LM_OUT=/abs/dir LM_NEAR=x,z LM_HOUR=22 LM_TAG=night LM_HUD=0 LM_SORT=area (largest lot first)
// Teleports the player in front of the n-th POI of the type (nearest to LM_NEAR, default city
// centre), settles, places the debug camera and saves <out>/<type>_<idx>_<view>.png.
import path from 'node:path';

export default async (page, h) => {
  if (process.env.LM_HUD === '0') await page.addStyleTag({ content: '#ui{display:none !important}' });
  // service / display vehicles and clerks are off by default in test mode
  await h.evalG((G) => {
    G.landmarks.spawnVehicles = true;
    G.landmarks.spawnClerks = true;
    G.landmarks.spawnCustomers = true;
  });
  for (const type of (process.env.LM_TYPE || 'convenience_store').split(',')) await one(page, h, type);
};

async function one(page, h, type) {
  const idx = Number(process.env.LM_IDX || 0);
  const views = (process.env.LM_VIEW || 'ext').split(',');
  const out = process.env.LM_OUT || '/tmp';
  const near = (process.env.LM_NEAR || '0,0').split(',').map(Number);
  const info = await h.evalG(
    async (G, a) => {
      const pois = G.world.poisOfType(a.type).slice().sort((p, q) => Math.hypot(p.x - a.nx, p.z - a.nz) - Math.hypot(q.x - a.nx, q.z - a.nz));
      if (a.sort === 'area') {
        const area = (p) => {
          const r = G.landmarks.get(p.id);
          return r ? r.bounds.w * r.bounds.d : 0;
        };
        pois.sort((p, q) => area(q) - area(p));
      }
      const poi = pois[a.idx];
      if (!poi) return { error: 'no poi ' + a.type + ' #' + a.idx + ' (have ' + pois.length + ')' };
      const rec = G.landmarks.get(poi.id);
      const b = rec.bounds;
      const fx = Math.sin(b.yaw);
      const fz = Math.cos(b.yaw);
      // stand on the street side in front of the lot
      const sx = b.cx + fx * (b.d * 0.5 + 6);
      const sz = b.cz + fz * (b.d * 0.5 + 6);
      G.debug.camRelease();
      if (a.hour !== null) G.sky.setHour(a.hour);
      G.debug.teleport(sx, sz);
      let r2 = rec;
      for (let i = 0; i < 8; i++) {
        G.debug.settle(30000);
        r2 = G.landmarks.get(poi.id);
        if (r2.lod === 0) break;
        G.debug.advance(0.5, { render: false });
      }
      // staff / customers / display vehicles spawn on a 0.5–0.7 s cadence
      G.debug.advance(1.6, { render: false });
      return { poi: { id: poi.id, name: poi.name, x: poi.x, y: poi.y, z: poi.z, yaw: poi.yaw }, bounds: b, spots: r2.spots, built: r2.built, lod: r2.lod, stats: G.landmarks.stats(), errors: G.debug.errors.length };
    },
    { type, idx, sort: process.env.LM_SORT || '', nx: near[0], nz: near[1], hour: process.env.LM_HOUR ? Number(process.env.LM_HOUR) : null }
  );
  if (info.error) {
    console.log(info.error);
    return;
  }
  console.log(JSON.stringify({ poi: info.poi, built: info.built, lod: info.lod, spots: Object.keys(info.spots || {}), stats: info.stats }));
  const b = info.bounds;
  const fx = Math.sin(b.yaw);
  const fz = Math.cos(b.yaw);
  const rx = Math.cos(b.yaw);
  const rz = -Math.sin(b.yaw);
  for (const view of views) {
    let cam;
    if (view === 'ext') {
      const span = Math.max(b.w, b.d);
      const dist = span < 8 ? 7 : Math.max(span * 0.5 + 16, 24);
      cam = [b.cx + fx * dist + rx * dist * 0.6, b.y + 8 + span * 0.12, b.cz + fz * dist + rz * dist * 0.6, b.cx, b.y + 3 + span * 0.03, b.cz - fz * span * 0.1];
    } else if (view === 'front') {
      const dist = b.d * 0.5 + 9;
      cam = [b.cx + fx * dist, b.y + 2.0, b.cz + fz * dist, b.cx, b.y + 2.5, b.cz - fz * 2];
    } else if (view === 'top') {
      cam = [b.cx + fx * 12, b.y + 45, b.cz + fz * 12, b.cx, b.y, b.cz];
    } else if (view === 'bay') {
      // inside the first service bay, from the shutter side looking at the back wall
      const bay = info.spots.bay[0];
      cam = [bay.x + fx * 3.2 + rx * 1.8, bay.y + 2.4, bay.z + fz * 3.2 + rz * 1.8, bay.x - fx * 4 - rx * 1.0, bay.y + 1.0, bay.z - fz * 4 - rz * 1.0];
    } else if (view === 'bayr') {
      // from the first bay toward the right-hand side wall (workbench / office)
      const bay = info.spots.bay[info.spots.bay.length - 1];
      cam = [bay.x + fx * 2.6 - rx * 1.2, bay.y + 2.0, bay.z + fz * 2.6 - rz * 1.2, bay.x + rx * 9 - fx * 2.5, bay.y + 0.9, bay.z + rz * 9 - fz * 2.5];
    } else if (view === 'bench') {
      // diagonally from the last bay toward the back right corner (workbench)
      const bay = info.spots.bay[info.spots.bay.length - 1];
      cam = [bay.x + rx * 0.8 + fx * 1.5, bay.y + 1.75, bay.z + rz * 0.8 + fz * 1.5, bay.x + rx * 7 - fx * 3.5, bay.y + 1.1, bay.z + rz * 7 - fz * 3.5];
    } else if (view === 'side') {
      // from the last bay straight at the right-hand side wall, a little toward the front
      const bay = info.spots.bay[info.spots.bay.length - 1];
      cam = [bay.x - rx * 0.5, bay.y + 1.7, bay.z - rz * 0.5, bay.x + rx * 8 + fx * 2.0, bay.y + 1.5, bay.z + rz * 8 + fz * 2.0];
    } else if (view === 'door' || view === 'int') {
      const door = info.spots && info.spots.door && info.spots.door[0];
      const clerk = info.spots && info.spots.clerk && info.spots.clerk[0];
      const dx = door ? door.x : info.poi.x;
      const dz = door ? door.z : info.poi.z;
      const dy = door ? door.y : info.poi.y;
      const yaw = door ? door.yaw : b.yaw + Math.PI;
      const lx = Math.sin(yaw);
      const lz = Math.cos(yaw);
      if (view === 'door') cam = [dx - lx * 1.0, dy + 1.7, dz - lz * 1.0, dx + lx * 8, dy + 1.2, dz + lz * 8];
      else {
        const tx = clerk ? clerk.x : dx + lx * 6;
        const tz = clerk ? clerk.z : dz + lz * 6;
        void tx;
        void tz;
        // from a front corner of the room, looking diagonally across the floor
        const off = Number(process.env.LM_OFF || 2.6);
        const cx = Math.cos(yaw);
        const cz = -Math.sin(yaw);
        cam = [dx + lx * 1.4 + cx * off, dy + 2.25, dz + lz * 1.4 + cz * off, dx + lx * 9 - cx * off * 1.4, dy + 0.6, dz + lz * 9 - cz * off * 1.4];
      }
      // walk the player in through the door so the interior tracking is exercised
      await h.evalG((G, a) => G.debug.teleport(a.x, a.z), { x: dx + lx * 2.5, z: dz + lz * 2.5 });
    }
    await h.evalG((G, c) => G.debug.cam(c[0], c[1], c[2], c[3], c[4], c[5]), cam);
    await h.advance(0.6);
    const file = path.join(out, `${type}_${idx}_${view}${process.env.LM_TAG ? '_' + process.env.LM_TAG : ''}.png`);
    await h.shot(file);
    console.log('shot ' + file);
  }
  const after = await h.evalG((G) => ({ errors: G.debug.errors.map((e) => e.msg + ' @' + e.system).slice(0, 5), indoors: G.interiors.current ? G.interiors.current.name : null, atlas: G.landmarks.stats().atlasUploads, stats: G.debug.stats() }));
  console.log(JSON.stringify(after));
}
