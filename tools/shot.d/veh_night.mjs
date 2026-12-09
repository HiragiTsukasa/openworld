// MUGEN CITY — vehicles package visual checks (night lamps, UFO, searchlight, underbody, detached
// bumper, jet at speed).
//
//   node tools/shot.mjs --q high --script tools/shot.d/veh_night.mjs
//   env: VEH_OUT=/abs/dir (default shots/veh)   VEH_ONLY=head,ufo,heli,side,bumper,jet (subset)
//
// Writes <name>_<quality>.png per scene. Every scene sets up what it shows (time, weather, spot).

import fs from 'node:fs';
import path from 'node:path';
import { SHOTS } from '../lib.mjs';

export default async (page, h) => {
  const out = process.env.VEH_OUT || path.join(SHOTS, 'veh');
  fs.mkdirSync(out, { recursive: true });
  const only = (process.env.VEH_ONLY || 'head,ufo,heli,side,bumper,jet').split(',');
  const q = await h.evalG((G) => G.quality.level);
  const shot = (name) => h.shot(path.join(out, name + '_' + q + '.png'));

  // common: a quiet straight road, no traffic / pedestrians in the way
  const spot = await h.evalG((G) => {
    G.debug.setWeather('clear');
    if (G.npcs && G.npcs.clear) G.npcs.clear();
    if (G.traffic) G.traffic.density = 0;
    const sp = G.debug.findDriveSpot(-20, 120, { length: 160 }) || { x: -20, z: 120, yaw: 0 };
    G.debug.teleport(sp.x, sp.z);
    G.player.teleport(sp.x - Math.cos(sp.yaw) * 30, NaN, sp.z + Math.sin(sp.yaw) * 30, sp.yaw);
    G.debug.settle(30000);
    if (G.traffic && G.traffic.clearNear) G.traffic.clearNear({ x: sp.x, y: 0, z: sp.z }, 200);
    window.__vehSpot = sp;
    return sp;
  });
  h.log('spot ' + JSON.stringify(spot));

  // ---- headlights on asphalt at 22:00: sedan + bus ---------------------------------------------
  if (only.includes('head')) {
    for (const id of ['sedan', 'bus']) {
      await h.evalG((G, id) => {
        const sp = window.__vehSpot;
        G.debug.setTime(22);
        const v = G.vehicles.spawn(id, { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw, engineOn: true });
        v.setLights('on');
        G.debug.advance(1.2, { render: false });
        const fx = Math.sin(v.yaw);
        const fz = Math.cos(v.yaw);
        const L = v.def.dims.length;
        // rear three-quarter chase view, a little to the side
        G.debug.cam(v.pos.x - fx * (L + 5) + fz * 2.5, v.pos.y + 3.6, v.pos.z - fz * (L + 5) - fx * 2.5, v.pos.x + fx * 7, v.pos.y + 0.3, v.pos.z + fz * 7);
        window.__vehV = v;
      }, id);
      await h.advance(0.3);
      await shot('head_' + id);
      await h.evalG((G) => {
        const v = window.__vehV;
        const fx = Math.sin(v.yaw);
        const fz = Math.cos(v.yaw);
        // from the front side, low: pools and cones against the road
        G.debug.cam(v.pos.x + fx * 13 + fz * 6, v.pos.y + 2.2, v.pos.z + fz * 13 - fx * 6, v.pos.x + fx * 3, v.pos.y + 0.4, v.pos.z + fz * 3);
      });
      await h.advance(0.1);
      await shot('headfront_' + id);
      await h.evalG((G) => {
        G.vehicles.despawn(window.__vehV);
        window.__vehV = null;
      });
    }
  }

  // ---- bus on its side: the underbody ------------------------------------------------------------
  if (only.includes('side')) {
    await h.evalG((G) => {
      const sp = window.__vehSpot;
      G.debug.setTime(13);
      const v = G.vehicles.spawn('bus', { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw });
      G.debug.advance(0.5, { render: false });
      // tip it over onto its right side
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      const hq = Math.SQRT1_2;
      const qy = { x: 0, y: Math.sin(v.yaw / 2), z: 0, w: Math.cos(v.yaw / 2) };
      // roll 90° about the forward axis, applied after the yaw
      const rx = fx * hq;
      const rz = fz * hq;
      const q = { x: rx * qy.w + rz * qy.y, y: hq * qy.y, z: rz * qy.w - rx * qy.y, w: hq * qy.w };
      v.body.setTranslation({ x: v.pos.x, y: v.pos.y + 1.6, z: v.pos.z }, true);
      v.body.setRotation(q, true);
      v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      G.debug.advance(2.5, { render: false });
      const bq = v.body.rotation();
      const up = { x: 2 * (bq.x * bq.y - bq.w * bq.z), y: 1 - 2 * (bq.x * bq.x + bq.z * bq.z), z: 2 * (bq.y * bq.z + bq.w * bq.x) };
      // camera on the side the underbody faces
      G.debug.cam(v.pos.x - up.x * 7.5 + fx * 4, v.pos.y + 3.2, v.pos.z - up.z * 7.5 + fz * 4, v.pos.x, v.pos.y + 0.4, v.pos.z);
      window.__vehV = v;
    });
    await h.advance(0.2);
    await shot('side_bus');
    await h.evalG((G) => {
      G.vehicles.despawn(window.__vehV);
      window.__vehV = null;
    });
  }

  // ---- detached bumper on the ground ---------------------------------------------------------------
  if (only.includes('bumper')) {
    const info = await h.evalG((G) => {
      const sp = window.__vehSpot;
      G.debug.setTime(13);
      const v = G.vehicles.spawn('sedan', { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw });
      G.debug.advance(0.5, { render: false });
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      G.debug.cam(v.pos.x + fx * 7.5 + fz * 4, v.pos.y + 2.4, v.pos.z + fz * 7.5 - fx * 4, v.pos.x + fx * 2.2, v.pos.y + 0.3, v.pos.z + fz * 2.2);
      G.debug.advance(0.1, { render: false });
      let n = 0;
      const names = [];
      const off = G.events.on('vehicle:detach', (e) => {
        n++;
        names.push(e.name);
      });
      v.damageZone('front', 1);
      G.debug.advance(3, { render: false });
      off();
      window.__vehV = v;
      return { detachEvents: n, names, front: v.zoneDamage.front };
    });
    h.log('bumper ' + JSON.stringify(info));
    await h.advance(0.2);
    await shot('bumper_sedan');
    await h.evalG((G) => {
      G.vehicles.despawn(window.__vehV);
      window.__vehV = null;
    });
  }

  // ---- UFO from below at night -------------------------------------------------------------------
  if (only.includes('ufo')) {
    await h.evalG((G) => {
      const sp = window.__vehSpot;
      G.debug.setTime(23);
      const v = G.vehicles.spawn('ufo', { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw, airborne: true, alt: 14 });
      G.debug.advance(1.5, { render: false });
      G.debug.cam(v.pos.x + 9, v.pos.y - 11.5, v.pos.z + 7, v.pos.x, v.pos.y - 0.5, v.pos.z);
      window.__vehV = v;
    });
    await h.advance(0.3);
    await shot('ufo_below');
    await h.evalG((G) => {
      const v = window.__vehV;
      G.debug.cam(v.pos.x + 26, v.pos.y - 9, v.pos.z + 20, v.pos.x, v.pos.y - 5, v.pos.z);
    });
    await h.advance(0.1);
    await shot('ufo_far');
    await h.evalG((G) => {
      G.vehicles.despawn(window.__vehV);
      window.__vehV = null;
    });
  }

  // ---- police helicopter searchlight at night ----------------------------------------------------
  if (only.includes('heli')) {
    await h.evalG((G) => {
      const sp = window.__vehSpot;
      G.debug.setTime(23);
      const v = G.vehicles.spawn('police_heli', { pos: { x: sp.x, z: sp.z }, yaw: sp.yaw, airborne: true, alt: 32 });
      const c = v.controller;
      if (c) {
        c.searchOn = true;
        c.searchTarget = G.player;
      }
      G.player.teleport(sp.x + Math.sin(sp.yaw) * 14, NaN, sp.z + Math.cos(sp.yaw) * 14, sp.yaw);
      G.debug.advance(2.5, { render: false });
      G.debug.cam(v.pos.x + 40, v.pos.y - 4, v.pos.z + 32, v.pos.x, v.pos.y - 15, v.pos.z);
      window.__vehV = v;
    });
    await h.advance(0.3);
    await shot('heli_search');
    await h.evalG((G) => {
      const v = window.__vehV;
      // from above the rotor: nothing of the cone may reach up past the lamp
      G.debug.cam(v.pos.x + 16, v.pos.y + 9, v.pos.z + 12, v.pos.x, v.pos.y - 3, v.pos.z);
    });
    await h.advance(0.1);
    await shot('heli_search_top');
    await h.evalG((G) => {
      G.vehicles.despawn(window.__vehV);
      window.__vehV = null;
    });
  }

  // ---- jet at top speed ----------------------------------------------------------------------------
  if (only.includes('jet')) {
    const info = await h.evalG((G) => {
      const sp = window.__vehSpot;
      G.debug.setTime(16.5);
      const v = G.vehicles.spawn('jet', { pos: { x: sp.x - 2500, z: sp.z }, yaw: Math.PI / 2, airborne: true, alt: 420, speed: 200 });
      G.player.teleport(v.pos.x + 4, v.pos.y, v.pos.z, 0);
      G.player.enterVehicle(v, 0, { instant: true });
      G.input.simulate({ throttle: 1, buttons: { special2: true } });
      let vmax = 0;
      for (let i = 0; i < 40; i++) {
        G.debug.advance(0.5, { render: false });
        vmax = Math.max(vmax, v.speed);
      }
      G.debug.settle(20000);
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      G.debug.cam(v.pos.x - fx * 26 + fz * 12, v.pos.y + 5, v.pos.z - fz * 26 - fx * 12, v.pos.x + fx * 4, v.pos.y, v.pos.z + fz * 4);
      window.__vehV = v;
      return { speed: +v.speed.toFixed(1), vmax: +vmax.toFixed(1), kmh: Math.round(v.speed * 3.6), alt: Math.round(v.pos.y) };
    });
    h.log('jet ' + JSON.stringify(info));
    await h.advance(0.05);
    await shot('jet_speed');
    await h.evalG((G) => {
      G.input.simulate(null);
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      G.vehicles.despawn(window.__vehV);
      window.__vehV = null;
    });
  }
};
