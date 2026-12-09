// map-eco shots: radar on foot downtown, full map (default / island / street zoom), radar in a
// helicopter at ~240 m and ~650 m. Prints G.minimap.radarStats per radar shot.
//   MAPECO_OUT=/abs/dir/prefix node tools/shot.mjs --touch 1 --script tools/shot.d/mapeco_map.mjs
import path from 'node:path';

export default async (page, h) => {
  const out = process.env.MAPECO_OUT || '/tmp/mapeco';
  const dir = path.dirname(out);
  const pre = path.basename(out);
  const shot = (n) => h.shot(path.join(dir, pre + '_' + n + '.png'));
  const stats = async (tag) => console.log(tag, JSON.stringify(await h.evalG((G) => G.minimap.radarStats)));
  // on foot downtown
  await h.evalG((G) => {
    G.debug.setTime(10);
    const s = G.debug.findDriveSpot ? G.debug.findDriveSpot(-20, 120) : null;
    const p = s || { x: -20, z: 120 };
    G.debug.teleport(p.x, p.z);
  });
  await h.settle(30000);
  await h.evalG((G) => G.debug.advance(0.6));
  await shot('foot');
  await stats('foot');
  // full map: default zoom, island zoom, street zoom
  await h.evalG((G) => G.minimap.open());
  await h.evalG((G) => G.debug.advance(0.3));
  await shot('map_default');
  await h.evalG((G) => {
    G.minimap.setZoom(0);
    G.debug.advance(0.3);
  });
  await shot('map_island');
  await h.evalG((G) => {
    G.minimap.close();
    G.minimap.open({ zoom: 2 });
    G.debug.advance(0.3);
    G.minimap.flushMapTiles(20000);
    G.debug.advance(0.1);
  });
  console.log('tiles', JSON.stringify(await h.evalG((G) => G.minimap.mapTiles)));
  await shot('map_street');
  await h.evalG((G) => G.minimap.close());
  // helicopter over downtown
  await h.evalG((G) => {
    G.debug.teleport(200, 300);
    const v = G.debug.spawnVehicle('helicopter', { pos: { x: 200, y: G.world.heightAt(200, 300) + 1, z: 300 }, yaw: Math.PI * 1.25 });
    G.debug.enterVehicle(v);
    G.debug.advance(0.5, { render: false });
    v.setTransform(250, 260, 350, Math.PI * 1.25);
    G.input.simulate({ lift: 0.1 });
    G.debug.advance(1.5, { render: false });
  });
  await h.settle(30000);
  await h.evalG((G) => G.debug.advance(2.5));
  await shot('heli240');
  await stats('heli240');
  await h.evalG((G) => {
    const v = G.player.vehicle;
    if (v) v.setTransform(-200, 650, -600, Math.PI * 0.9);
    G.debug.advance(2.5, { render: false });
  });
  await h.settle(30000);
  await h.evalG((G) => G.debug.advance(0.5));
  await shot('heli650');
  await stats('heli650');
};
