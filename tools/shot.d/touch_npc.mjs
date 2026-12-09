// touch-npc shots: on-foot controls by day (joystick ring, button labels), car, UFO (special2),
// the ダウン screen (controls hidden), phone home / activities / music / ムゲン便, gun shop list,
// photo mode, busy downtown pedestrians.
//   TOUCH_OUT=/abs/dir/prefix TOUCH_ONLY=foot,ufo node tools/shot.mjs --touch 1 --script tools/shot.d/touch_npc.mjs
import path from 'node:path';

export default async (page, h) => {
  const out = process.env.TOUCH_OUT || '/tmp/touch';
  const only = process.env.TOUCH_ONLY ? process.env.TOUCH_ONLY.split(',') : null;
  const want = (k) => !only || only.includes(k);
  const dir = path.dirname(out);
  const pre = path.basename(out);
  const shot = (n) => h.shot(path.join(dir, pre + '_' + n + '.png'));
  const closeAll = () =>
    h.evalG((G) => {
      if (G.photo && G.photo.active) G.photo.exit();
      if (G.ui.panelOpen) G.ui.closePanel();
      if (G.phone && G.phone.isOpen) G.phone.close();
    });
  const phoneApp = async (id, name) => {
    await closeAll();
    await h.evalG((G, a) => G.phone.open(a), id);
    await h.wait(900);
    await shot(name);
  };

  if (want('foot')) {
    await h.evalG((G) => {
      G.debug.setTime(13);
      G.debug.advance(1);
    });
    await shot('foot_spawn');
  }
  if (want('downtown')) {
    await h.evalG((G) => {
      G.npcs.ambient = true;
      G.debug.setTime(12);
      const s = G.debug.findDriveSpot(-20, 120, { length: 60 }) || { x: -20, z: 120, yaw: 0 };
      G.debug.teleport(s.x, s.z);
      G.player.yaw = s.yaw || 0;
      if (G.cameraRig) {
        G.cameraRig.yaw = s.yaw || 0;
        if (G.cameraRig.snap) G.cameraRig.snap();
      }
    });
    for (let i = 0; i < 4; i++) await h.evalG((G) => G.debug.advance(1.5, { render: false }));
    await h.settle(15000);
    await h.evalG((G) => G.debug.advance(1));
    console.log('peds', JSON.stringify(await h.evalG((G) => G.npcs.stats())));
    await shot('downtown_day');
  }
  if (want('car')) {
    await closeAll();
    await h.evalG((G) => {
      const P = G.player;
      const s = G.debug.findDriveSpot(P.pos.x, P.pos.z, { length: 40 }) || { x: P.pos.x, z: P.pos.z, yaw: 0 };
      const v = G.debug.spawnVehicle('sedan', { pos: { x: s.x, y: NaN, z: s.z }, yaw: s.yaw || 0 });
      G.debug.enterVehicle(v);
      G.debug.advance(1.5);
    });
    await shot('car');
  }
  if (want('ufo')) {
    await closeAll();
    await h.evalG((G) => {
      const P = G.player;
      if (P.vehicle) P.exitVehicle({ instant: true });
      const x = P.pos.x + 8;
      const z = P.pos.z + 8;
      const v = G.debug.spawnVehicle('ufo', { pos: { x, y: G.world.heightAt(x, z) + 12, z }, yaw: 0 });
      G.debug.enterVehicle(v);
      G.debug.advance(1.5);
    });
    console.log('ufo', JSON.stringify(await h.evalG((G) => ({ ctx: G.input.context, s2: G.input.getActionLabel('special2'), shown: !!(G.touch.button('special2') && !G.touch.button('special2').classList.contains('mg-hidden')) }))));
    await shot('ufo');
    await h.evalG((G) => {
      const P = G.player;
      if (P.vehicle) P.exitVehicle({ instant: true });
      G.debug.advance(1);
    });
  }
  if (want('down')) {
    await closeAll();
    await h.evalG((G) => {
      G.player.setInvincible && G.player.setInvincible(false);
      G.player.kill({ type: 'bullet' });
      G.debug.advance(2.5);
    });
    console.log('down', JSON.stringify(await h.evalG((G) => ({ state: G.player.state, shown: G.touch.shown, by: G.touch.hiddenBy }))));
    await shot('down');
    await h.evalG((G) => {
      G.player.respawn();
      G.debug.advance(1);
    });
  }
  if (want('phone')) {
    await closeAll();
    await h.evalG((G) => G.phone.open());
    await h.wait(900);
    await shot('phone_home');
    await phoneApp('activities', 'app_activities');
    await phoneApp('music', 'app_music');
    await phoneApp('jobs', 'app_jobs');
  }
  if (want('shop')) {
    await closeAll();
    await h.evalG((G) => {
      const p = G.world.pois.find((q) => q.type === 'gun_shop');
      if (p) G.debug.teleport(p.x + 3, p.z + 3);
      G.debug.setTime(13);
      G.debug.advance(0.5, { render: false });
      G.shops.open(p || 'gun_shop');
      G.debug.advance(0.3);
    });
    await h.wait(900);
    await shot('gun_shop');
    await closeAll();
    await h.evalG((G) => {
      const p = G.world.pois.find((q) => q.type === 'convenience_store');
      if (p) G.shops.open(p);
      G.debug.advance(0.3);
    });
    await h.wait(900);
    await shot('konbini');
  }
  if (want('photo')) {
    await closeAll();
    await h.evalG((G) => {
      G.photo.enter();
      G.debug.advance(0.3);
    });
    await h.wait(700);
    await shot('photo');
    await closeAll();
  }
  if (want('pause')) {
    await closeAll();
    await h.evalG((G) => {
      if (G.sandbox && G.sandbox.markUsed) G.sandbox.markUsed();
      G.menus.openPause();
    });
    await h.wait(800);
    await shot('pause');
    await h.evalG((G) => G.menus.closePause());
    await phoneApp('save', 'app_save');
    await closeAll();
  }
};
