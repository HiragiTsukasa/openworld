// MUGEN CITY — stab-core visual checks.
//
//   node tools/shot.mjs --q high --script tools/shot.d/stab_shots.mjs
//   env: STAB_OUT=/abs/dir (default shots/stab)
//
// 1. wheelie_<q>.png — a motorcycle wheelie driven only by simulated input (stick pulled back +
//    throttle, the bike lean axis of input.js), seen from the side with the world frozen
//    (time scale 0) so the frame shows the pose the controller produced.
// 2. showcase_car_night.png / showcase_car_day.png — G.debug.showcase(car, {time}) studio views.

import fs from 'node:fs';
import path from 'node:path';
import { SHOTS } from '../lib.mjs';

export default async (page, h) => {
  const out = process.env.STAB_OUT || path.join(SHOTS, 'stab');
  fs.mkdirSync(out, { recursive: true });
  const q = await h.evalG((G) => G.quality.level);

  // ---- wheelie from simulated input ---------------------------------------------------------------
  const info = await h.evalG((G) => {
    G.debug.setTime(16.5);
    G.debug.setWeather('clear');
    if (G.npcs) G.npcs.clear();
    const sp = G.debug.findDriveSpot(-20, 120, { length: 160 }) || { x: -20, z: 120, yaw: 0 };
    G.debug.teleport(sp.x, sp.z);
    G.player.teleport(sp.x, NaN, sp.z, sp.yaw);
    G.debug.settle(30000);
    if (G.traffic && G.traffic.clearNear) G.traffic.clearNear({ x: sp.x, y: 0, z: sp.z }, 120);
    const bike = G.vehicles.spawn('motorcycle', { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw });
    G.debug.advance(0.3, { render: false });
    G.player.enterVehicle(bike, 0, { instant: true });
    G.debug.advance(0.2, { render: false });
    G.input.simulate({ throttle: 1, brake: 0 });
    G.debug.advance(1.2, { render: false });
    G.input.simulate({ move: { x: 0, y: -0.9 }, throttle: 1, brake: 0 });
    let maxPitch = 0;
    for (let i = 0; i < 24; i++) {
      G.debug.advance(1 / 30, { renderEach: i > 18 });
      const c = bike.controller;
      if (c && c.pitch > maxPitch) maxPitch = c.pitch;
    }
    // freeze the world for the photo (the simulated stick stays held)
    window.__stabRel = G.time.pushScale(0);
    const p = bike.pos;
    const yaw = bike.yaw !== undefined ? bike.yaw : sp.yaw;
    // rear three-quarter view from over the lane (the kerb side may be a wall)
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    G.debug.cam(p.x - fx * 4.2 - rx * 2.4, p.y + 1.5, p.z - fz * 4.2 - rz * 2.4, p.x + fx * 0.5, p.y + 0.8, p.z + fz * 0.5);
    for (let i = 0; i < 3; i++) G.debug.render();
    return { pitch: +(bike.controller ? bike.controller.pitch : 0).toFixed(3), maxPitch: +maxPitch.toFixed(3), inputPitch: +(G.input.pitch || 0).toFixed(2), kmh: Math.round((bike.speed || 0) * 3.6) };
  });
  await h.shot(path.join(out, 'wheelie_' + q + '.png'));
  console.log('WHEELIE ' + JSON.stringify(info));
  await h.evalG((G) => {
    if (window.__stabRel) window.__stabRel();
    G.input.simulate(null);
    G.debug.camRelease();
    G.player.exitVehicle({ instant: true });
    G.vehicles.clear();
  });

  // ---- showcase: a car in the studio, night and day -----------------------------------------------
  for (const time of ['night', 'day']) {
    await h.evalG((G, time) => {
      const car = G.vehicles.spawn('sedan', { pos: { x: G.player.pos.x + 6, z: G.player.pos.z }, yaw: 0 });
      // lamps on (head / tail), so the night view shows them next to the night-lit emissives
      car.lightsMode = 'on';
      G.debug.advance(0.2, { render: false });
      window.__stabCar = car;
      const m = car.model;
      G.debug.showcase(m && m.isObject3D ? m : m && (m.group || m.root), { time, yaw: 0.6 });
      G.debug.render();
    }, time);
    await h.shot(path.join(out, 'showcase_car_' + time + '.png'));
    await h.evalG((G) => {
      G.debug.showcase(null);
      G.vehicles.clear();
    });
  }
};
