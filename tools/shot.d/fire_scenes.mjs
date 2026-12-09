// Fire / destruction / combat readability scene shots (fire-combat package).
//
//   FS_OUT=/abs/dir FS_TAG=high FS_ONLY=crown,crew,rubble,flame,grenade,heli \
//     node tools/shot.mjs --q high --out /abs/dir/x.png --script tools/shot.d/fire_scenes.mjs
//
//   crown   — forest wildfire at dusk: flames in the crowns, then charred snags
//   crew    — a fire truck that has followed the front (the fire moved 55 m down the road)
//   rubble  — charred rubble at night: ember glow + ash rim
//   flame   — a flamethrower swept over tarmac: a line of small ground fires
//   grenade — a grenade in flight (3 frames: smoke trail + blinking light)
//   heli    — a damaged ambient helicopter trailing smoke
// Prints `FS <tag> <name> {...}` with the scene facts.
const OUT = process.env.FS_OUT || '/tmp';
const TAG = process.env.FS_TAG || 'q';
const ONLY = (process.env.FS_ONLY || 'crown,crew,rubble,flame,grenade,heli').split(',');

const runway = (G) => {
  const R = G.world.sites && G.world.sites.runway;
  if (!R) return null;
  const X0 = R.x - Math.sin(R.yaw) * 260;
  const Z0 = R.z - Math.cos(R.yaw) * 260;
  G.debug.camRelease();
  G.debug.teleport(X0, Z0);
  G.player.teleport(X0, NaN, Z0, R.yaw);
  G.debug.settle(15000);
  G.debug.advance(0.3, { render: false });
  const fx = Math.sin(R.yaw);
  const fz = Math.cos(R.yaw);
  const y = G.player.pos.y;
  window.__rw = { X0, Z0, fx, fz, y, at: (d, side = 0) => ({ x: X0 + fx * d - fz * side, y, z: Z0 + fz * d + fx * side }) };
  return { y };
};

export default async (page, h) => {
  const say = (name, info) => console.log('FS ' + TAG + ' ' + name + ' ' + JSON.stringify(info));
  const reset = () =>
    h.evalG((G) => {
      G.debug.camRelease();
      G.player.invincible = true;
      G.fire.clear(true);
      if (G.traffic && G.traffic.clear) G.traffic.clear();
      G.weather.set('clear', { instant: true });
      G.weather.wetness = 0;
    });

  if (ONLY.includes('crown')) {
    await reset();
    const info = await h.evalG((G) => {
      const W = G.world;
      const V = G.vegetation;
      let seed = 11;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      let spot = null;
      for (let i = 0; i < 6000 && !spot; i++) {
        const x = (rnd() - 0.5) * 9000;
        const z = (rnd() - 0.5) * 7000;
        if (W.biomeAt(x, z) === 'forest' && !W.isWater(x, z) && V.densityAt(x, z) > 0.5 && G.fire.fuelAt(x, z) > 0.3 && !V.burntAt(x, z)) spot = { x, z };
      }
      if (!spot) return null;
      G.debug.setTime(18.3);
      G.debug.teleport(spot.x, spot.z);
      G.player.teleport(spot.x, NaN, spot.z);
      G.debug.settle(20000);
      const tall = V.treesNear({ x: spot.x, y: 0, z: spot.z }, 50, [])
        .map((t) => ({ x: t.x, y: t.y, z: t.z, height: t.height, burnt: t.burnt, broken: t.broken, species: t.species }))
        .filter((t) => !t.burnt && !t.broken && t.height >= 9)
        .sort((a, b) => Math.hypot(a.x - spot.x, a.z - spot.z) - Math.hypot(b.x - spot.x, b.z - spot.z));
      const t = tall[0];
      if (!t) return null;
      // watch from upwind, at a distance (standing in a wildfire ends the scene)
      const wd = G.weather.windDir || { x: 0.55, y: 0.83 };
      const wx = wd.x;
      const wz = wd.y !== undefined ? wd.y : wd.z || 0;
      const wl = Math.hypot(wx, wz) || 1;
      const up = { x: -wx / wl, z: -wz / wl };
      G.player.teleport(t.x + up.x * 46, NaN, t.z + up.z * 46);
      G.debug.seedRandom(7803);
      const f = G.fire.ignite({ x: t.x + 0.6, y: t.y, z: t.z + 0.6 }, { size: 1.4, instigator: G.player });
      window.__fs = { t, up };
      G.debug.advance(1, { render: false });
      return { tree: t.species, h: +t.height.toFixed(1), lit: !!f, cells1: G.fire.cellCount, fuel: +G.fire.fuelAt(t.x, t.z).toFixed(2), risk: +G.fire.risk(t.x, t.z).toFixed(2), rain: G.weather.rainIntensity, wet: G.weather.wetness, d: +Math.hypot(t.x - G.player.pos.x, t.z - G.player.pos.z).toFixed(1) };
    });
    say('crown', info);
    if (info) {
      for (const [name, secs, dist] of [['a', 9, 30], ['b', 8, 36], ['c', 70, 36]]) {
        const st = await h.evalG(
          (G, a) => {
            G.debug.advance(a.secs, { render: false });
            const { t, up } = window.__fs;
            const gx = t.x + up.x * a.dist;
            const gz = t.z + up.z * a.dist;
            G.debug.cam(gx, Math.max(G.world.groundAt(gx, gz), t.y) + 7, gz, t.x, t.y + t.height * 0.6, t.z);
            G.debug.advance(0.4);
            const s = G.fire.stats();
            return { cells: s.cells, crowns: s.crowns, crownFlames: s.crownFlames, crownTop: +(+s.crownTop || 0).toFixed(1), flames: s.flames, chars: s.chars };
          },
          { secs, dist }
        );
        await h.shot(OUT + '/fs_' + TAG + '_crown_' + name + '.png');
        say('crown_' + name, st);
      }
    } else say('crown', { none: true });
  }

  if (ONLY.includes('crew')) {
    await reset();
    const info = await h.evalG((G) => {
      const R = G.roads;
      const P = G.player;
      G.debug.setTime(17.2);
      let seed = 23;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      let pick = null;
      for (let i = 0; i < 60 && !pick; i++) {
        const q = R.randomLaneNear(P.pos.x, P.pos.z, 60, 900 + i * 40, rnd);
        if (!q || !q.lane || q.lane.length < 240 || q.lane.traffic === false || q.lane.segment.bridge || q.lane.segment.tunnel) continue;
        const a = R.lanePoint(q.lane, 110, {});
        const ok = (pt) => Math.abs(pt.y - G.world.heightAt(pt.x, pt.z)) < 0.6 && !G.world.isWater(pt.x, pt.z) && G.fire.fuelAt(pt.x, pt.z) === 0;
        if (!ok(a) || !ok(R.lanePoint(q.lane, 10, {})) || !ok(R.lanePoint(q.lane, 170, {})) || !ok(R.lanePoint(q.lane, 225, {}))) continue;
        pick = { lane: q.lane, a: { x: a.x, y: a.y, z: a.z } };
      }
      if (!pick) return null;
      const side = { x: pick.a.x + 30, z: pick.a.z + 30 };
      G.debug.teleport(side.x, side.z);
      P.teleport(side.x, NaN, side.z);
      G.debug.settle(20000);
      G.debug.seedRandom(7804);
      const A = pick.a;
      G.fire.ignite(A, { size: 1.6, fuel: 400, instigator: P });
      const from = R.lanePoint(pick.lane, 10, {});
      const job = G.traffic.dispatch('fire', A, { force: true, from: { x: from.x, z: from.z } });
      if (!job) return { job: false };
      for (let t = 0; t < 40 && job.phase !== 'onscene'; t += 0.5) G.debug.advance(0.5, { render: false });
      G.debug.advance(3, { render: false });
      // the front moves on: the first seat of fire is out, a new one burns 55 m down the road
      G.fire.extinguish(A, 10, 1);
      const b = R.lanePoint(pick.lane, 165, {});
      // on the far shoulder when that is bare ground too (a pool fire: it stays where it is)
      let B = { x: b.x, y: b.y, z: b.z };
      for (const off of [5, -5, 4, -4]) {
        const q = { x: b.x - b.dz * off, y: 0, z: b.z + b.dx * off };
        q.y = G.world.groundAt(q.x, q.z);
        if (G.fire.fuelAt(q.x, q.z) === 0 && Math.abs(q.y - b.y) < 0.5) {
          B = q;
          break;
        }
      }
      for (let i = -3; i <= 4; i++) G.fire.ignite({ x: B.x + b.dx * i * 3.4, y: B.y, z: B.z + b.dz * i * 3.4 }, { size: 1.3 + ((i * 7) & 3) * 0.2, fuel: 400, instigator: P });
      const phases = [job.phase];
      const v0 = job.vehicle;
      const c0 = G.fire.cellCount;
      let hosing = false;
      // until the truck has pulled up at the new front and its monitor is on the flames
      for (let t = 0; t < 60 && !hosing; t += 0.1) {
        G.debug.advance(0.1, { render: false });
        if (phases[phases.length - 1] !== job.phase) phases.push(job.phase);
        hosing = phases.length >= 3 && Math.abs(v0.speed) < 2 && G.fire.cellCount < c0 && Math.hypot(v0.pos.x - B.x, v0.pos.z - B.z) < 46;
      }
      const v = job.vehicle;
      window.__fs = { B, v };
      return { phases, d: +Math.hypot(v.pos.x - B.x, v.pos.z - B.z).toFixed(1), cells: G.fire.cellCount, jets: job.jets ? job.jets.length : null, t: +(+job.t || 0).toFixed(1) };
    });
    if (info && info.phases) {
      await h.evalG((G) => {
        const { B, v } = window.__fs;
        const mx = (B.x + v.pos.x) / 2;
        const mz = (B.z + v.pos.z) / 2;
        const dx = B.x - v.pos.x;
        const dz = B.z - v.pos.z;
        const l = Math.hypot(dx, dz) || 1;
        const cx = mx - (dz / l) * (12 + l * 0.5) - (dx / l) * (6 + l * 0.6);
        const cz = mz + (dx / l) * (12 + l * 0.5) - (dz / l) * (6 + l * 0.6);
        G.debug.cam(cx, G.world.groundAt(cx, cz) + 4.5, cz, mx, B.y + 1.6, mz);
        G.debug.advance(0.6);
      });
      await h.shot(OUT + '/fs_' + TAG + '_crew.png');
    }
    say('crew', info);
  }

  if (ONLY.includes('rubble')) {
    await reset();
    const st = await h.evalG(runway);
    if (st) {
      const res = await h.evalG((G) => {
        const D = G.destruction;
        const rw = window.__rw;
        G.debug.setTime(22.5);
        const made = [];
        for (let i = 0; i < 6; i++) {
          const q = rw.at(9 + (i % 3) * 3.2, -3.2 + Math.floor(i / 3) * 3.4);
          const s = D.spawn(i % 2 ? 'pallet_stack' : 'crate_stack', { x: q.x, y: NaN, z: q.z }, i * 0.7);
          if (!s) continue;
          made.push(s);
          if (s.ignite) s.ignite({ instigator: G.player });
          else s.charred = true;
        }
        G.debug.advance(0.6, { render: false });
        for (const s of made) D.break(s, { type: 'explosion', point: s.pos, instigator: G.player });
        G.debug.advance(14, { render: false });
        G.fire.clear(true);
        G.debug.advance(2, { render: false });
        const c = rw.at(11, -1.5);
        const e = rw.at(3.5, 3.5);
        G.debug.cam(e.x, rw.y + 1.5, e.z, c.x, rw.y + 0.2, c.z);
        G.debug.advance(0.4);
        const s = D.stats();
        return { made: made.length, charred: s.charred, resting: s.resting, colliders: s.rubbleColliders, cap: s.rubbleCap };
      });
      await h.shot(OUT + '/fs_' + TAG + '_rubble.png');
      say('rubble', res);
    } else say('rubble', { none: true });
  }

  if (ONLY.includes('flame')) {
    await reset();
    const st = await h.evalG(runway);
    if (st) {
      const res = await h.evalG((G) => {
        const rw = window.__rw;
        const C = G.combat;
        const P = G.player;
        G.debug.setTime(19.2);
        G.debug.give('flamethrower', 1);
        G.inventory.equip('flamethrower');
        G.debug.advance(0.4, { render: false });
        const eye = { x: P.pos.x, y: P.pos.y + 1.45, z: P.pos.z };
        const T = 3.2;
        for (let t = 0; t < T; t += 1 / 30) {
          const a = (t / T - 0.5) * 1.3;
          const fx = rw.fx * Math.cos(a) - rw.fz * Math.sin(a);
          const fz = rw.fz * Math.cos(a) + rw.fx * Math.sin(a);
          const l = Math.hypot(fx, -0.2, fz);
          C.fire(P, 'flamethrower', eye, { x: fx / l, y: -0.2 / l, z: fz / l });
          G.debug.advance(1 / 30, { render: false });
        }
        const g = G.weapons.jets.ground;
        const c = rw.at(6, 0);
        const e = rw.at(-4.5, 3.2);
        G.debug.cam(e.x, rw.y + 2.3, e.z, c.x, rw.y + 0.5, c.z);
        // keep the jet on for the frame
        for (let i = 0; i < 6; i++) {
          const l = Math.hypot(rw.fx, -0.2, rw.fz);
          C.fire(P, 'flamethrower', eye, { x: rw.fx / l, y: -0.2 / l, z: rw.fz / l });
          G.debug.advance(1 / 30);
        }
        return { ignitions: g.ignitions, burning: g.burning, cap: g.cap, cells: G.fire.cellCount, surface: G.world.surfaceAt(c.x, c.z) };
      });
      await h.shot(OUT + '/fs_' + TAG + '_flame.png');
      say('flame', res);
    } else say('flame', { none: true });
  }

  if (ONLY.includes('grenade')) {
    await reset();
    const st = await h.evalG(runway);
    if (st) {
      await h.evalG((G) => {
        const rw = window.__rw;
        const P = G.player;
        G.debug.setTime(18.6);
        const o = { x: P.pos.x, y: P.pos.y + 1.5, z: P.pos.z };
        G.combat.fire(P, 'grenade', o, { x: rw.fx * 0.8, y: 0.6, z: rw.fz * 0.8 });
        const L = G.weapons.projectiles.list;
        window.__fs = { p: L[L.length - 1] };
      });
      for (let i = 0; i < 3; i++) {
        const res = await h.evalG((G, i) => {
          const rw = window.__rw;
          const p = window.__fs.p;
          G.debug.advance(i === 0 ? 0.3 : 0.37, { render: false });
          // make sure the frame catches the light lit
          for (let k = 0; k < 8 && p && p.alive && p.light && !p.light.visible; k++) G.debug.advance(1 / 60, { render: false });
          const pos = p && p.pos ? p.pos : p && p.mesh ? p.mesh.position : null;
          const e = rw.at(-3.2, 2.2);
          const c = pos || rw.at(8, 0);
          G.debug.cam(e.x, rw.y + 1.6, e.z, (c.x + rw.at(5, 0).x) / 2, (c.y + rw.y + 1.5) / 2, (c.z + rw.at(5, 0).z) / 2);
          G.debug.advance(1 / 60);
          return { alive: !!(p && p.alive), y: pos ? +(pos.y - rw.y).toFixed(2) : null, light: !!(p && p.light && p.light.visible), trail: !!(p && p.trail) };
        }, i);
        await h.shot(OUT + '/fs_' + TAG + '_grenade_' + (i + 1) + '.png');
        say('grenade_' + (i + 1), res);
      }
    } else say('grenade', { none: true });
  }

  if (ONLY.includes('heli')) {
    await reset();
    const res = await h.evalG((G) => {
      const A = G.transit.air;
      const p = G.player;
      G.debug.setTime(16.5);
      A.setEnabled(true);
      G.debug.advance(0.3, { render: false });
      const c = A.helis.find((x) => x.modelId === 'news_heli') || A.helis[0];
      if (!c) return null;
      c.x = p.pos.x + 22;
      c.z = p.pos.z + 30;
      c.y = p.pos.y + 30;
      c.vx = 0;
      c.vz = 0;
      c.phase = 'cruise';
      c.wp = null;
      G.debug.advance(0.4, { render: false });
      const hp0 = c.hp;
      // damage it to about a third through its hit entity (what bullets do)
      const ent = c.hitEnt;
      if (ent && ent.takeDamage) ent.takeDamage(c.maxHp * 0.68, { type: 'bullet', instigator: p, point: { x: c.x, y: c.y, z: c.z } });
      for (let i = 0; i < 20; i++) {
        G.debug.advance(0.2, { render: false });
        A.update(0.2);
      }
      const e = { x: c.x - 13, y: c.y - 6, z: c.z - 15 };
      G.debug.cam(e.x, e.y, e.z, c.x, c.y + 0.6, c.z);
      G.debug.advance(0.3);
      return { model: c.modelId, hp0, hp: Math.round(c.hp), max: c.maxHp, smoke: c.smokeLevel === undefined ? null : c.smokeLevel, burnt: !!c.burnt };
    });
    await h.shot(OUT + '/fs_' + TAG + '_heli.png');
    say('heli', res);
  }
  await h.evalG((G) => {
    G.debug.camRelease();
    G.player.invincible = false;
    G.fire.clear(true);
  });
};
