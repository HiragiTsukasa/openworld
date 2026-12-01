// Screenshot tour of the gameplay slice (visual verification, ARCHITECTURE §19):
//
//   node tools/shot.mjs --script tools/shot.d/slice.mjs [--q high] [--outdir /abs/dir]
//
// Saves foot.png, car.png, title.png, pause.png, phone.png, map.png, action.png into --outdir
// (default: shots/slice/). Works on the flat test scene and on the real world.

import path from 'node:path';

export default async (page, h) => {
  const i = process.argv.indexOf('--outdir');
  const dir = i > 0 ? path.resolve(process.argv[i + 1]) : path.resolve('shots/slice');
  const out = (name) => path.join(dir, name + '.png');

  // a spot with room: the world spawn point, or the open side of the flat test scene
  await h.evalG((G) => {
    const w = G.world;
    const sp = w && w.spawnPoint && Number.isFinite(w.spawnPoint.x) ? w.spawnPoint : { x: 0, z: -30, yaw: Math.PI };
    G.__shotBase = { x: sp.x, z: sp.z, yaw: sp.yaw || 0 };
    G.debug.teleport(sp.x, sp.z);
    G.player.teleport(sp.x, NaN, sp.z, sp.yaw || 0);
  });
  await h.settle();

  // 1. on foot, from behind, walking
  await h.evalG((G) => {
    G.input.simulate({ move: { x: 0, y: 1 } });
    G.debug.advance(0.8);
  });
  await h.shot(out('foot'));
  await h.simulate(null);

  // 2. driving a sedan, other vehicles + pedestrians around
  await h.evalG((G) => {
    const B = G.__shotBase;
    const p = G.player;
    p.teleport(B.x, NaN, B.z, B.yaw);
    const at = (d, side) => ({ x: B.x + Math.sin(B.yaw) * d - Math.cos(B.yaw) * side, z: B.z + Math.cos(B.yaw) * d + Math.sin(B.yaw) * side });
    const car = G.vehicles.spawn('sedan', { pos: at(0, 3), yaw: B.yaw, color: 0xc0392b });
    G.vehicles.spawn('taxi', { pos: at(16, -4), yaw: B.yaw + 0.5 });
    G.vehicles.spawn('motorcycle', { pos: at(11, 7), yaw: B.yaw - 0.6 });
    G.vehicles.spawn('bus', { pos: at(30, 10), yaw: B.yaw + 1.2 });
    G.npcs.spawn({ pos: at(13, 1), behavior: 'idle', seed: 3 });
    G.npcs.spawn({ pos: at(15, 2.2), behavior: 'idle', seed: 8, yaw: B.yaw + 2 });
    G.debug.advance(0.6);
    p.enterVehicle(car);
    G.input.simulate({ throttle: 1, steer: 0.12 });
    G.debug.advance(1.3);
  });
  await h.shot(out('car'));
  await h.simulate(null);

  // 3. action: explosion ahead (particles, light flash, shake)
  await h.evalG((G) => {
    const p = G.player;
    p.exitVehicle({ instant: true });
    G.debug.advance(0.3);
    p.setInvincible(true);
    G.sandbox.spawn('explosion', null, { distance: 11, damage: 10, force: 2000 });
    G.debug.advance(0.12);
  });
  await h.shot(out('action'));
  await h.evalG((G) => {
    G.debug.advance(2);
    G.player.setInvincible(false);
    G.police.clear();
  });

  // 4. phone, full map, pause, title
  await h.evalG((G) => {
    G.news.post('ムゲンシティに新しい住人がやってきた', 'gossip');
    G.phone.open();
    G.debug.advance(0.1);
  });
  await h.shot(out('phone'));
  await h.evalG((G) => {
    G.phone.close();
    G.ui.minimap.setWaypoint(G.player.pos.x + 120, G.player.pos.z - 200);
    G.minimap.open();
    G.debug.advance(0.6);
  });
  await h.shot(out('map'));
  await h.evalG((G) => {
    G.ui.closePanel();
    G.ui.minimap.setWaypoint(null);
    G.menus.openPause();
    G.debug.advance(0.1);
  });
  await h.shot(out('pause'));
  await h.evalG((G) => {
    G.menus.closePause();
    G.menus.openSettings();
    G.debug.advance(0.1);
  });
  await h.shot(out('settings'));
  await h.evalG((G) => {
    G.ui.closePanel();
    G.menus.showTitle();
    G.debug.advance(1.5);
  });
  await h.shot(out('title'));
  await h.evalG((G) => {
    G.menus.continueGame();
    G.vehicles.clear();
    G.npcs.clear();
  });
  h.log('saved slice screenshots to ' + dir);
};
