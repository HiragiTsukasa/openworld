// Screenshot tour of the integrated foundation build (placeholder world + gameplay slice):
//
//   node tools/shot.mjs --script tools/shot.d/integration.mjs [--q high] [--outdir /abs/dir]
//
// Saves title.png, loading.png, foot.png, drive.png, night.png, bird.png, coast.png, map.png and
// the portrait layout checks foot-360x640.png / drive-360x640.png / foot-430x932.png into
// --outdir (default shots/integration/).

import path from 'node:path';

export default async (page, h) => {
  const i = process.argv.indexOf('--outdir');
  const dir = i > 0 ? path.resolve(process.argv[i + 1]) : path.resolve('shots/integration');
  const out = (name) => path.join(dir, name + '.png');
  const base = page.viewportSize();
  // the renderer picks a new frame size up on its next render; the camera framing follows it
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height });
    await h.wait(120);
    await h.evalG((G) => {
      G.debug.advance(0.1);
      G.cameraRig.snap();
      G.debug.advance(0.2);
    });
  };

  // 1. title over the cinematic camera, then the loading card of a new game
  await h.evalG((G) => {
    G.debug.setTime(8);
    G.menus.showTitle();
    G.traffic.spawnStarter();
    G.debug.advance(2);
  });
  await h.shot(out('title'));
  await h.evalG((G) => {
    G.menus._showLoading(true);
    G.menus._setLoadProgress(0.62);
  });
  await page.screenshot({ path: out('loading') });
  await h.evalG(async (G) => {
    G.menus._showLoading(false);
    await G.menus.startNewGame({ confirm: false });
    G.debug.advance(1.2);
  });

  // 2. on foot at the spawn point (starter car at the curb), walking towards the street
  await h.evalG((G) => {
    G.input.simulate({ move: { x: 0, y: 1 } });
    G.debug.advance(0.7);
  });
  await h.shot(out('foot'));
  await h.simulate(null);

  // portrait layout on small / large phones
  for (const [w, hh] of [[360, 640], [430, 932]]) {
    await resize(w, hh);
    await h.shot(out('foot-' + w + 'x' + hh));
  }
  await resize(base.width, base.height);

  // 3. driving the starter car down the lane
  await h.evalG((G) => {
    const p = G.player;
    const car = G.traffic.starter || G.traffic.spawnStarter();
    G.npcs.spawn({ pos: { x: car.pos.x + 4.5, z: car.pos.z + 16 }, behavior: 'idle', seed: 3 });
    G.npcs.spawn({ pos: { x: car.pos.x + 5.2, z: car.pos.z + 17.5 }, behavior: 'idle', seed: 8, yaw: 2 });
    G.vehicles.spawn('taxi', { pos: { x: car.pos.x - 3.4, z: car.pos.z + 34 }, yaw: Math.PI });
    G.vehicles.spawn('kei_truck', { pos: { x: car.pos.x + 0.2, z: car.pos.z + 26 }, yaw: 0 });
    G.debug.advance(0.5, { render: false });
    p.enterVehicle(car);
    G.input.simulate({ throttle: 1 });
    G.debug.advance(1.6);
  });
  await h.shot(out('drive'));
  await resize(360, 640);
  await h.shot(out('drive-360x640'));
  await resize(base.width, base.height);
  await h.simulate(null);

  // 4. night in the city centre (headlights on)
  await h.evalG((G) => {
    const p = G.player;
    const car = p.vehicle;
    G.input.simulate({ brake: 1 });
    G.debug.advance(2, { render: false });
    G.input.simulate(null);
    G.debug.setTime(21.5);
    if (car && car.setLights) car.setLights('on');
    G.debug.advance(0.5);
  });
  await h.shot(out('night'));

  // 5. full map
  await h.evalG((G) => {
    G.minimap.open();
    G.debug.advance(0.5);
  });
  await h.shot(out('map'));

  // 6. bird's eye over the city at noon, then the coast with the sea
  await h.evalG((G) => {
    G.ui.closePanel();
    G.debug.setTime(12.5);
    G.hud.setVisible(false);
    G.touch.setVisible(false);
    G.debug.cam(-650, 520, 780, -60, 0, -40);
    G.debug.advance(0.3);
  });
  await h.shot(out('bird'));
  await h.evalG((G) => {
    const p = G.player;
    p.exitVehicle({ instant: true });
    G.debug.camRelease();
    G.hud.setVisible(true);
    G.touch.setVisible(true);
    G.debug.setTime(17.2);
    // the beach, looking out to sea
    let x = -2000;
    for (let r = 2000; r < 5000; r += 5) {
      if (G.world.isWater(-r, 150)) {
        x = -r + 22;
        break;
      }
    }
    G.debug.teleport(x, 150);
    p.yaw = -Math.PI / 2;
    G.cameraRig.yaw = -Math.PI / 2;
    G.cameraRig.snap();
    G.debug.settle();
    G.debug.advance(0.6);
  });
  await h.shot(out('coast'));
  await h.evalG((G) => {
    G.debug.setTime(8);
    G.vehicles.clear();
    G.npcs.clear();
  });
  h.log('saved integration screenshots to ' + dir);
};
