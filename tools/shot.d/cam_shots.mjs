// Camera / animation / landmark review shots (package cam-anim-lm).
//
//   CAM=title,stunt,aim,veh,anim,lm CAM_OUT=/abs/dir node tools/shot.mjs --touch 1 --script tools/shot.d/cam_shots.mjs
//
// title  title cinematic over the live world (G.menus.showTitle)
// stunt  stunt jump in the air + result card (bot-armed: slow motion + side camera like a player)
// aim    pistol aimed at an NPC (hands up)
// veh    chase cameras: helicopter, plane, boat, tank turret, UFO (cameraHints)
// anim   skates, hoverboard, drone pilot
// lm     airport runway by day; ferris wheel + temple at night (run with --q low for the low check)
const OUT = (process.env.CAM_OUT || '/tmp').replace(/\/$/, '') + '/';
const WANT = new Set((process.env.CAM || 'title,stunt,aim,veh,anim,lm').split(','));

export default async (page, h) => {
  const log = (...a) => console.log('[cam]', ...a);
  const clean = () =>
    h.evalG((G) => {
      if (G.ui.panelOpen) G.ui.closePanel();
      if (G.menus && G.menus.titleShown && G.menus.hideTitle) G.menus.hideTitle();
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      if (G.sandbox && G.sandbox.gadgets && G.sandbox.gadgets.stop) G.sandbox.gadgets.stop();
      G.input.simulate(null);
      G.debug.camRelease();
      G.cameraRig.setMode('follow', { blend: 0 });
    });

  if (WANT.has('title')) {
    const r = await h.evalG((G, hour) => {
      const sp = G.world.spawnPoint;
      G.player.teleport(sp.x, NaN, sp.z, sp.yaw);
      G.debug.setTime(hour);
      G.menus.showTitle();
      G.debug.advance(4, { render: false });
      return { mode: G.cameraRig.mode, title: { ...G.cameraRig.title } };
    }, Number(process.env.CAM_HOUR) || 17.2);
    log('title', JSON.stringify(r));
    await h.settle(8000);
    await h.evalG((G) => G.debug.advance(0.3));
    await h.shot(OUT + 'cam_title_a.png');
    await h.evalG((G) => G.debug.advance(20, { render: false }));
    await h.evalG((G) => G.debug.advance(0.2));
    await h.shot(OUT + 'cam_title_b.png');
    await clean();
  }

  if (WANT.has('stunt')) {
    const j = await h.evalG((G, idx) => {
      G.debug.setTime(16);
      const S = G.activities.parts.stunts;
      const hAt = (x, z) => G.world.heightAt(x, z);
      const flat = (q) => Math.abs(hAt(q.lipX + q.fx * 30, q.lipZ + q.fz * 30) - hAt(q.lipX - q.fx * 30, q.lipZ - q.fz * 30)) < 3;
      const j = idx >= 0 ? S.jumps[idx] : S.jumps.find(flat) || S.jumps[0];
      const x = j.lipX - j.fx * 30;
      const z = j.lipZ - j.fz * 30;
      G.debug.teleport(x, z);
      const v = G.debug.spawnVehicle('sports', { pos: { x, y: NaN, z }, yaw: j.yaw });
      G.debug.enterVehicle(v);
      G.debug.advance(0.5);
      S.botJump(S.jumps.indexOf(j), 28);
      return { id: j.id, i: S.jumps.indexOf(j), n: S.jumps.length };
    }, process.env.CAM_JUMP ? Number(process.env.CAM_JUMP) : -1).catch((e) => ({ err: String(e) }));
    log('stunt', JSON.stringify(j));
    for (let i = 0; i < 30; i++) {
      const s = await h.evalG((G) => {
        G.debug.advance(0.15, { render: false });
        return G.activities.parts.stunts.state().jump;
      });
      if (s && s.air && s.t > 0.35) {
        log('air', JSON.stringify(s), JSON.stringify(await h.evalG((G) => ({ touch: G.touch.visible, block: G.cameraRig.lastBlock }))));
        await h.evalG((G) => G.debug.advance(0.05));
        await h.shot(OUT + 'cam_stunt_air.png');
        break;
      }
    }
    for (let i = 0; i < 30; i++) {
      const s = await h.evalG((G) => {
        G.debug.advance(0.25, { render: false });
        const j = G.activities.parts.stunts.state().jump;
        return !!(j && j.done) || !j;
      });
      if (s) break;
    }
    await h.evalG((G) => G.debug.advance(0.3));
    await h.wait(400);
    await h.shot(OUT + 'cam_stunt_result.png');
    log('after', JSON.stringify(await h.evalG((G) => ({ j: G.activities.parts.stunts.state().jump, touch: G.touch.visible, mode: G.cameraRig.mode }))));
    await clean();
  }
};
