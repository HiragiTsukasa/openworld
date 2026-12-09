// Camera / animation / landmark review shots (package cam-anim-lm).
//
//   CAM=title,stunt,aim,veh,anim,lm CAM_OUT=/abs/dir node tools/shot.mjs --touch 1 --script tools/shot.d/cam_shots.mjs
//
// title  title cinematic over the live world (G.menus.showTitle)
// stunt  stunt jump in the air + result card (bot-armed: slow motion + side camera like a player)
// aim    pistol aimed at an NPC (hands up)
// veh    chase cameras: helicopter, plane, boat, tank turret, UFO (cameraHints)
// anim   skates, hoverboard, drone pilot
// lm     airport runway by day; ferris wheel + temple at night (run with --q low for the low check;
//        CAM_LM=ferris_wheel CAM_LM_R=250 CAM_LM_H=90 for a far LOD1 view, CAM_TAG names the file)
const OUT = (process.env.CAM_OUT || '/tmp').replace(/\/$/, '') + '/';
const WANT = new Set((process.env.CAM || 'title,stunt,aim,veh,anim,lm').split(','));

export default async (page, h) => {
  const log = (...a) => console.log('[cam]', ...a);
  const clean = () =>
    h.evalG((G) => {
      if (G.ui.panelOpen) G.ui.closePanel();
      if (G.menus && G.menus.titleShown && G.menus.hideTitle) G.menus.hideTitle();
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      for (const v of [...(G.entities.byType('vehicle') || [])]) if (!v.persistent && G.vehicles.despawn) G.vehicles.despawn(v);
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

  if (WANT.has('aim')) {
    const st = await h.evalG((G) => {
      G.debug.setTime(15);
      const s = G.debug.findDriveSpot(-20, 120, { length: 60 }) || { x: -20, z: 120, yaw: 0 };
      G.debug.teleport(s.x, s.z);
      G.player.yaw = s.yaw || 0;
      G.cameraRig.yaw = s.yaw || 0;
      G.cameraRig.snap();
      G.inventory.give('pistol');
      G.inventory.equip('pistol');
      for (let i = 0; i < 3; i++) G.debug.spawnNpc({ pos: { x: s.x + Math.sin(s.yaw) * 12 + i * 2, z: s.z + Math.cos(s.yaw) * 12 } });
      G.debug.advance(0.5, { render: false });
      G.input.simulate({ buttons: { aim: true } });
      G.debug.advance(1.2);
      const R = G.cameraRig;
      return { aiming: G.player.aiming, mode: R.mode, dist: R.distance, fov: R.fov, target: !!G.player.aimTarget };
    });
    log('aim', JSON.stringify(st));
    await h.shot(OUT + 'cam_aim_pistol.png');
    await clean();
  }

  if (WANT.has('indoor')) {
    const st = await h.evalG((G) => {
      G.debug.setTime(13);
      const sp = G.world.spawnPoint;
      const shops = G.world.pois.filter((p) => p.type === 'convenience_store').sort((a, b) => Math.hypot(a.x - sp.x, a.z - sp.z) - Math.hypot(b.x - sp.x, b.z - sp.z));
      const poi = shops[0];
      const door = G.interiors.doorSpot(poi.id);
      G.debug.teleport(door.x, door.z);
      G.debug.settle(6000);
      const c = G.interiors.counterSpot(poi.id);
      // a step inside the door, facing in
      const x = c.x + (door.x - c.x) * 0.4;
      const z = c.z + (door.z - c.z) * 0.4;
      G.player.teleport(x, NaN, z, Math.atan2(c.x - door.x, c.z - door.z));
      G.cameraRig.snap();
      G.debug.advance(1.5);
      return { poi: poi.id, indoors: G.interiors.isIndoors, rig: G.cameraRig.indoors, dist: G.cameraRig.distance, camY: G.camera.position.y - G.player.pos.y, fov: G.cameraRig.fov };
    });
    log('indoor', JSON.stringify(st));
    await h.shot(OUT + 'cam_indoor.png');
    await clean();
  }

  if (WANT.has('veh')) {
    const list = [
      ['helicopter', 3500, 1450, 40, 0],
      ['prop_plane', 3500, 1450, 160, 50],
      ['speedboat', 3230, -260, 0, 14],
      ['tank', 3500, 1450, 0, 0],
      ['ufo', 3500, 1450, 25, 0],
      ['hover_car', 3500, 1450, 0, 0],
    ];
    for (const [id, x, z, up, speed] of list) {
      if (process.env.CAM_VEH && !process.env.CAM_VEH.split(',').includes(id)) continue;
      const st = await h.evalG(
        (G, a) => {
          const [id, x, z, up, speed] = a;
          G.debug.setTime(14);
          G.debug.teleport(x, z);
          G.debug.settle(6000);
          const gy = id === 'speedboat' ? 0.5 : G.world.groundAt ? G.world.groundAt(x, z) : G.world.heightAt(x, z);
          const v = G.debug.spawnVehicle(id, { pos: { x, y: gy + 0.6 + up, z }, yaw: Math.PI / 2 });
          G.debug.enterVehicle(v);
          if (speed && v.body) v.body.setLinvel({ x: speed, y: 0, z: 0 }, true);
          for (let i = 0; i < 20; i++) {
            if (v.setControls) v.setControls({ throttle: speed ? 1 : 0, collective: up ? 0.55 : 0 });
            G.debug.advance(0.1, { render: false });
          }
          if (id === 'tank') {
            G.cameraRig.yaw += 0.9;
            G.debug.advance(0.6, { render: false });
          }
          G.debug.advance(0.1);
          const r = G.cameraRig.rig || {};
          return { id, mode: G.cameraRig.mode, dist: +G.cameraRig.distance.toFixed(2), rig: { dist: +(r.dist || 0).toFixed(2), h: r.height, fov: r.fov && +r.fov.toFixed(1), hinted: r.hinted, turret: r.turret, kind: r.kind }, hints: v.cameraHints || null };
        },
        [id, x, z, up, speed]
      );
      log('veh', JSON.stringify(st));
      await h.shot(OUT + 'cam_veh_' + id + '.png');
      await clean();
    }
  }
  if (WANT.has('anim')) {
    // [gadget, move input, sprint, seconds, camera yaw offset (side view), label]
    const list = [
      ['skates', 1, false, 3.2, 1.3, 'skate'],
      ['skates', 1, true, 2.4, 1.0, 'skate_boost'],
      ['hoverboard', 1, false, 3.0, 1.4, 'hoverboard'],
      ['drone', 0, false, 2.0, 0, 'drone'],
    ];
    for (const [id, mv, sprint, sec, yawOff, label] of list) {
      const st = await h.evalG(
        (G, a) => {
          const [id, mv, sprint, sec, yawOff] = a;
          G.debug.setTime(13);
          G.debug.teleport(3500, 1450);
          G.debug.settle(6000);
          G.player.teleport(3500, NaN, 1450, Math.PI / 2);
          G.gadgets.equip(id, { grant: true });
          G.gadgets.use();
          G.input.simulate({ move: { x: 0, y: mv }, buttons: { sprint } });
          G.debug.advance(sec, { render: false });
          const ch = G.player.character;
          if (id === 'drone') {
            // look at the pilot from the drone's side: release the drone camera to a close orbit
            G.debug.camRelease();
            G.cameraRig.setMode('follow', { blend: 0 });
            G.cameraRig.yaw = G.player.yaw + Math.PI * 0.85;
            G.cameraRig.snap();
          } else {
            G.cameraRig.yaw = G.player.yaw + yawOff;
            G.cameraRig.snap();
          }
          G.debug.advance(0.1);
          const m = G.player.motion;
          return { id, state: G.player.state, ch: ch.state, speed: +Math.hypot(m.vx || 0, m.vz || 0).toFixed(1) };
        },
        [id, mv, sprint, sec, yawOff]
      );
      log('anim', JSON.stringify(st));
      await h.shot(OUT + 'cam_anim_' + label + '.png');
      // side close-up (the chase view shows the back)
      await h.evalG((G) => {
        const m = G.player.motion;
        const dt = 0.034;
        const px = G.player.pos.x + (m.vx || 0) * dt;
        const pz = G.player.pos.z + (m.vz || 0) * dt;
        const py = G.player.pos.y;
        const y = G.player.yaw;
        const rx = Math.cos(y);
        const rz = -Math.sin(y);
        G.debug.cam(px + rx * 3.2 + Math.sin(y) * 1.2, py + 1.3, pz + rz * 3.2 + Math.cos(y) * 1.2, px, py + 0.8, pz);
        G.debug.advance(dt);
      });
      await h.shot(OUT + 'cam_anim_' + label + '_side.png');
      await clean();
    }
  }
  if (WANT.has('lm')) {
    // runway by day from the threshold (edge + approach lights), then the ferris wheel and a temple
    // at night (run with --q low for the low-quality night check)
    const shots = (process.env.CAM_LM || 'runway,ferris_wheel,temple').split(',');
    for (const what of shots) {
      const st = await h.evalG((G, a) => {
        const [what, R, H] = a;
        const W = G.world;
        let px, pz, tx, ty, tz, py;
        if (what === 'runway') {
          G.debug.setTime(11);
          const term = W.pois.find((p) => p.type === 'airport_terminal');
          const rw = term && term.data && term.data.runway;
          if (!rw) return { what, err: 'no runway' };
          const dx = Math.sin(rw.yaw);
          const dz = Math.cos(rw.yaw);
          const half = (rw.length || 1800) / 2;
          const side = (rw.width || 45) * 0.5 - 6;
          // on the runway near the threshold, inside one edge-light row, looking down the runway
          px = rw.x - dx * (half - 40) - dz * side;
          pz = rw.z - dz * (half - 40) + dx * side;
          tx = rw.x - dx * (half - 340);
          tz = rw.z - dz * (half - 340);
          G.debug.teleport(px, pz);
          G.debug.settle(8000);
          py = W.heightAt(px, pz) + 3;
          ty = W.heightAt(tx, tz) - 10;
        } else {
          G.debug.setTime(21.5);
          const poi = W.pois.find((p) => p.type === what);
          if (!poi) return { what, err: 'no poi' };
          // in front of the lot (POI yaw = the street side)
          const a = poi.yaw || 0;
          const r = R || (what === 'temple' ? 60 : 95);
          px = poi.x + Math.sin(a) * r;
          pz = poi.z + Math.cos(a) * r;
          G.debug.teleport(px, pz);
          G.debug.settle(8000);
          py = W.heightAt(px, pz) + (H || (what === 'temple' ? 26 : 20));
          tx = poi.x;
          tz = poi.z;
          ty = W.heightAt(tx, tz) + (what === 'temple' ? 4 : 30);
        }
        G.debug.cam(px, py, pz, tx, ty, tz);
        G.debug.advance(1.0);
        return { what, q: G.quality && G.quality.level, hour: +G.time.hour.toFixed(1) };
      }, [what, Number(process.env.CAM_LM_R) || 0, Number(process.env.CAM_LM_H) || 0]);
      log('lm', JSON.stringify(st));
      await h.shot(OUT + 'cam_lm_' + what + (process.env.CAM_TAG ? '_' + process.env.CAM_TAG : '') + '.png');
      await clean();
    }
  }
};
