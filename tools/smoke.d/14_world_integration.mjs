// Smoke scenario: the real island integrated with the engine (world ↔ render / physics / tests).
//   - approxHeightAt: matches heightAt, is fast on cold ground and never fills the tile cache
//   - test-position finders (G.debug.findDriveSpot / findOpenGround / findSeaSpot / findShore /
//     findClearSpot) return valid spots on the real island
//   - every G.world.waterBodies entry renders (lake shore polygon at its level, rivers slope)
//   - lanes around the spawn are free of static colliders; the home sits on a quiet street
//   - a car mounts the bevelled kerb without being launched
//   - the far fog range grows with the camera altitude (camera.far follows it)
//   - no road crosses itself; interchange ramps never cross the expressway main line
export default async (page, h) => {
  await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    if (G.player.state !== 'foot') G.player.respawn();
    G.debug.seedRandom(14);
    const sp = G.world.spawnPoint;
    G.debug.teleport(sp.x, sp.z);
  });
  await h.settle();

  // ---- approxHeightAt ------------------------------------------------------------------------
  const ah = await h.evalG((G) => {
    const W = G.world;
    const out = { n: 0, maxErr: 0, sumErr: 0, at: null };
    const sp = W.spawnPoint;
    // loaded ground around the spawn: the cached path is exact
    for (let i = 0; i < 200; i++) {
      const x = sp.x + ((i * 37) % 120) - 60;
      const z = sp.z + ((i * 53) % 120) - 60;
      W.heightAt(x, z);
      const e = Math.abs(W.approxHeightAt(x, z) - W.heightAt(x, z));
      if (e > out.cachedErr || out.cachedErr === undefined) out.cachedErr = e;
    }
    // the whole island (mostly cold ground): close to heightAt
    const pts = [];
    for (let x = -6000; x <= 6000; x += 397) for (let z = -6000; z <= 6000; z += 401) pts.push([x, z]);
    const t0 = performance.now();
    let sum = 0;
    for (let r = 0; r < 4; r++) for (const p of pts) sum += W.approxHeightAt(p[0] + r * 3.1, p[1] - r * 2.3);
    out.approxMs = performance.now() - t0;
    out.approxCalls = pts.length * 4;
    out.sum = Number.isFinite(sum);
    for (const p of pts) {
      // (approx first: isWater / heightAt fill the tile cache, after which approx is exact)
      const a = W.approxHeightAt(p[0] + 1.7, p[1] + 2.9);
      if (W.isWater(p[0], p[1])) continue;
      const b = W.heightAt(p[0] + 1.7, p[1] + 2.9);
      const e = Math.abs(a - b);
      out.n++;
      out.sumErr += e;
      if (e > out.maxErr) {
        out.maxErr = e;
        out.at = [p[0], p[1], +a.toFixed(2), +b.toFixed(2)];
      }
    }
    out.meanErr = out.sumErr / Math.max(1, out.n);
    return out;
  });
  h.log('approxHeightAt ' + JSON.stringify(ah));
  h.assert(ah.sum && ah.cachedErr < 1e-6, 'approxHeightAt is exact on cached ground (' + ah.cachedErr + ')');
  h.assert(ah.n > 200 && ah.meanErr < 0.25 && ah.maxErr < 2.5, 'approxHeightAt follows heightAt across the island (mean ' + ah.meanErr.toFixed(3) + ' m, max ' + ah.maxErr.toFixed(2) + ' m at ' + JSON.stringify(ah.at) + ')');
  h.assert(ah.approxMs < 400, 'approxHeightAt is fast on cold ground (' + ah.approxCalls + ' calls in ' + ah.approxMs.toFixed(0) + ' ms)');

  // ---- test-position finders -------------------------------------------------------------------
  const ts = await h.evalG((G) => {
    const W = G.world;
    const R = G.roads;
    const sp = W.spawnPoint;
    const out = {};
    const d = G.debug.findDriveSpot(sp.x, sp.z, { length: 80 });
    out.drive = !!d && ['street', 'arterial', 'rural'].includes(d.type) && d.length >= 80;
    if (d) {
      let on = 0;
      for (let s = 0; s <= 80; s += 10) {
        const lp = R.lanePoint(d.lane, d.s + s, {});
        if (R.isOnRoad(lp.x, lp.z) && W.surfaceAt(lp.x, lp.z) !== 'sidewalk') on++;
      }
      out.driveOn = on;
      out.driveDist = Math.hypot(d.x - sp.x, d.z - sp.z);
    }
    const og = G.debug.findOpenGround(sp.x, sp.z, { radius: 12 });
    out.open = !!og && !R.isOnRoad(og.x, og.z) && !W.isWater(og.x, og.z) && Math.abs(og.y - W.groundAt(og.x, og.z)) < 0.01;
    const sea = G.debug.findSeaSpot(sp.x, sp.z, { minDepth: 12 });
    out.sea = !!sea && W.waterLevelAt(sea.x, sea.z) === 0 && W.heightAt(sea.x, sea.z) < -12;
    const sh = G.debug.findShore(sp.x, sp.z);
    out.shore = !!sh && !W.isWater(sh.x, sh.z) && W.isWater(sh.seaX, sh.seaZ);
    const cs = G.debug.findClearSpot(sp.x, sp.z, { radius: 2.5 });
    out.clear = !!cs && Math.hypot(cs.x - sp.x, cs.z - sp.z) < 60;
    out.badInput = G.debug.findDriveSpot(NaN, NaN, { maxR: 10, types: ['nope'] }) === null;
    return out;
  });
  h.log('finders ' + JSON.stringify(ts));
  h.assert(ts.drive && ts.driveOn === 9, 'findDriveSpot: a straight lane stretch near the spawn (' + ts.driveOn + '/9 samples on the carriageway)');
  h.assert(ts.open && ts.sea && ts.shore && ts.clear && ts.badInput, 'findOpenGround / findSeaSpot / findShore / findClearSpot (' + [ts.open, ts.sea, ts.shore, ts.clear, ts.badInput] + ')');

  // ---- inland water renders ---------------------------------------------------------------------
  const wb = await h.evalG((G) => {
    const out = { bodies: G.world.waterBodies.length, meshes: G.water.bodies.length, bad: [] };
    const types = {};
    for (const b of G.world.waterBodies) {
      types[b.type] = (types[b.type] || 0) + 1;
      const m = G.water.bodies.find((q) => q.userData.body === b);
      if (!m) {
        out.bad.push(b.id + ': no mesh');
        continue;
      }
      const pos = m.geometry.attributes.position;
      let lo = Infinity;
      let hi = -Infinity;
      let x0 = Infinity;
      let x1 = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        lo = Math.min(lo, pos.getY(i));
        hi = Math.max(hi, pos.getY(i));
        x0 = Math.min(x0, pos.getX(i));
        x1 = Math.max(x1, pos.getX(i));
      }
      if (b.type === 'lake' && b.points) {
        let px0 = Infinity;
        let px1 = -Infinity;
        for (const p of b.points) {
          px0 = Math.min(px0, p.x);
          px1 = Math.max(px1, p.x);
        }
        if (Math.abs(lo - b.level) > 0.05 || Math.abs(hi - b.level) > 0.05) out.bad.push(b.id + ': lake surface ' + lo.toFixed(2) + '..' + hi.toFixed(2) + ' ≠ ' + b.level);
        if (x0 > px0 + 1 || x1 < px1 - 1) out.bad.push(b.id + ': lake mesh misses the shore');
        // water where the world says water
        const c = b.points[0];
        const ins = { x: c.x * 0.9 + (px0 + px1) * 0.05, z: c.z };
        out.lakeWater = G.world.waterLevelAt(ins.x, ins.z);
      } else if (b.type === 'river' && b.points) {
        const ys = b.points.map((p) => p.y);
        const drop = Math.max(...ys) - Math.min(...ys);
        if (drop > 2 && hi - lo < drop * 0.5) out.bad.push(b.id + ': river mesh is flat (' + (hi - lo).toFixed(1) + ' m vs ' + drop.toFixed(1) + ' m drop)');
        out.riverDrop = Math.max(out.riverDrop || 0, hi - lo);
      }
      if (!m.visible || !m.material) out.bad.push(b.id + ': hidden');
    }
    out.types = types;
    return out;
  });
  h.log('water bodies ' + JSON.stringify(wb));
  h.assert(wb.bodies >= 3 && wb.types.lake >= 1 && wb.types.river >= 1, 'the island has a lake and rivers (' + JSON.stringify(wb.types) + ')');
  h.assert(wb.meshes === wb.bodies && wb.bad.length === 0, 'every lake / river / pond renders with the right shape (' + wb.bad.join('; ') + ')');

  // ---- spawn street: lanes free of static colliders, quiet street -----------------------------------
  const st = await h.evalG((G) => {
    const W = G.world;
    const R = G.roads;
    const sp = W.spawnPoint;
    const out = { lanes: 0, samples: 0, hits: [] };
    const GR = G.physics.GROUPS;
    const groups = GR.STATIC | GR.PROP;
    for (const lane of R.lanes) {
      const seg = lane.segment;
      if (!seg || seg.bridge || seg.type === 'runway' || seg.type === 'taxiway') continue;
      let near = false;
      for (let i = 0; i < lane.points.length; i += 4) if (Math.hypot(lane.points[i].x - sp.x, lane.points[i].z - sp.z) < 160) near = true;
      if (!near) continue;
      out.lanes++;
      for (let s = 2; s < lane.length - 2; s += 3) {
        const lp = R.lanePoint(lane, s, {});
        if (Math.hypot(lp.x - sp.x, lp.z - sp.z) > 160) continue;
        out.samples++;
        let hit = false;
        G.physics.overlapSphere({ x: lp.x, y: W.groundAt(lp.x, lp.z) + 1.3, z: lp.z }, 0.9, () => {
          hit = true;
        }, { groups });
        if (hit && out.hits.length < 6) out.hits.push([lane.id, Math.round(lp.x), Math.round(lp.z)]);
      }
    }
    const nl = R.nearestLane(sp.x, sp.z, 40);
    const seg = nl && nl.lane && nl.lane.segment;
    out.home = seg ? { type: seg.type, lanes: seg.lanes, oneWay: !!seg.oneWay, sidewalk: !!seg.sidewalk, dist: +nl.dist.toFixed(1) } : null;
    out.surface = W.surfaceAt(sp.x, sp.z);
    return out;
  });
  h.log('spawn street ' + JSON.stringify(st));
  h.assert(st.lanes >= 4 && st.samples > 100 && st.hits.length === 0, 'lanes around the spawn are free of static colliders (' + st.samples + ' samples, hits ' + JSON.stringify(st.hits) + ')');
  h.assert(st.home && st.home.type === 'street' && st.home.dist < 12, 'the home is on a quiet street (' + JSON.stringify(st.home) + ')');

  // ---- kerb: a car mounts it without being launched ----------------------------------------------
  // Deterministic set-up in separate steps (an earlier scenario may have left the player far
  // away, and a path check passes trivially over a chunk whose colliders are not built yet):
  // 1) find a drive spot and teleport there, 2) settle until the sidewalk / kerb colliders answer
  // a downward raycast, 3) choose, for both runs, a start whose path crosses the sidewalk with no
  // street furniture on it and no wall / fence right behind it (else try the next spot),
  // 4) per run: clear traffic near it, seed Math.random, spawn and drive.
  const KERB_RUNS = [[0.35, 12], [0.25, 18]];
  let kspot = null;
  let kcol = null;
  let starts = null;
  const tried = [];
  for (const off of [[0, 0], [140, 0], [-140, 0], [0, 140], [0, -140], [220, 220], [-220, -220]]) {
    const cand = await h.evalG((G, off) => {
      G.vehicles.clear();
      if (G.traffic && G.traffic.clear) G.traffic.clear();
      const sp = G.world.spawnPoint;
      const spot = G.debug.findDriveSpot(sp.x + off[0], sp.z + off[1], { length: 60, left: 1.2, right: 1.4, maxR: 600 });
      if (!spot) return null;
      const mid = G.roads.lanePoint(spot.lane, spot.s + spot.length * 0.5, {});
      G.debug.teleport(mid.x, mid.z);
      G.debug.settle(20000);
      G.debug.advance(0.2, { render: false });
      return { lane: spot.lane, s: spot.s, length: spot.length, mid: { x: Math.round(mid.x), z: Math.round(mid.z) } };
    }, off);
    if (!cand || tried.some((t) => t.lane === cand.lane && Math.abs(t.s - cand.s) < 30)) continue;
    tried.push(cand);
    // the sidewalk next to the lane: its colliders must exist before anything is measured
    for (let i = 0; i < 6; i++) {
      kcol = await h.evalG((G, sp) => {
        const GR = G.physics.GROUPS;
        let walk = 0;
        let hits = 0;
        for (let s = sp.s + 5; s < sp.s + sp.length - 5; s += 4) {
          const q = G.roads.lanePoint(sp.lane, s, {});
          const yaw = Math.atan2(q.dx, q.dz);
          // driver's left (left-hand traffic: the kerb side)
          for (let d = 1; d < 9; d += 0.5) {
            const x = q.x + Math.cos(yaw) * d;
            const z = q.z - Math.sin(yaw) * d;
            if (G.world.surfaceAt(x, z) !== 'sidewalk') continue;
            walk++;
            const hit = G.physics.raycast({ x, y: G.world.groundAt(x, z) + 3, z }, { x: 0, y: -1, z: 0 }, 6, { groups: GR.TERRAIN | GR.STATIC });
            if (hit && Math.abs(hit.point.y - G.world.groundAt(x, z)) < 0.45) hits++;
            break;
          }
        }
        if (walk === 0 || hits < walk) {
          G.debug.settle(20000);
          G.debug.advance(0.25, { render: false });
        }
        return { walk, hits };
      }, cand);
      if (kcol.walk === 0 || kcol.hits === kcol.walk) break;
    }
    if (!(kcol.walk > 0 && kcol.hits === kcol.walk)) continue;
    starts = await h.evalG((G, a) => {
      const { sp, runs } = a;
      const GR = G.physics.GROUPS;
      // nothing solid along the path (street furniture, knocked-over debris, cars, walls)
      const pathClear = (lp, yaw, d0, d1) => {
        for (let d = d0; d <= d1; d += 1) {
          const x = lp.x + Math.sin(yaw) * d, z = lp.z + Math.cos(yaw) * d;
          let hit = false;
          G.physics.overlapSphere({ x, y: G.world.groundAt(x, z) + 0.9, z }, 1.05, () => {
            hit = true;
          }, { groups: GR.STATIC | GR.PROP | GR.VEHICLE | GR.DEBRIS });
          if (hit) return false;
        }
        return true;
      };
      // [first sidewalk distance, distance where the sidewalk ends] along the path, or null
      const walkSpan = (lp, yaw, dist) => {
        let a0 = -1;
        for (let d = 1; d <= dist + 12; d += 0.5) {
          const w = G.world.surfaceAt(lp.x + Math.sin(yaw) * d, lp.z + Math.cos(yaw) * d) === 'sidewalk';
          if (w && a0 < 0) a0 = d;
          else if (!w && a0 >= 0) return [a0, d];
          if (a0 < 0 && d > dist) return null;
        }
        return a0 >= 0 ? [a0, dist + 12] : null;
      };
      const out = [];
      for (const [ang, spd] of runs) {
        let pick = null;
        for (let s = sp.s + 5; s < sp.s + sp.length - 5 && !pick; s += 1.5) {
          const q = G.roads.lanePoint(sp.lane, s, {});
          const y = Math.atan2(q.dx, q.dz) + ang; // towards the driver's left = the kerb
          const span = walkSpan(q, y, spd * 1.1);
          // the car (2.3 m from the centre to the bumper) must cross the whole sidewalk and 3 m
          // beyond it without touching anything
          if (span && pathClear(q, y, 2, span[1] + 3)) pick = { x: q.x, z: q.z, yaw: y, s, walk: span };
        }
        out.push(pick);
      }
      return out;
    }, { sp: cand, runs: KERB_RUNS });
    if (starts.every(Boolean)) {
      kspot = cand;
      break;
    }
  }
  h.log('kerb spot ' + JSON.stringify({ spot: kspot, colliders: kcol, tried: tried.length, starts }));
  h.assert(kspot, 'a kerb test spot with sidewalk colliders and a clear crossing (' + JSON.stringify({ tried, kcol, starts }) + ')');
  const kb = [];
  for (let i = 0; i < KERB_RUNS.length; i++) {
    const [ang, spd] = KERB_RUNS[i];
    const run = await h.evalG((G, a) => {
      const { st, ang, spd } = a;
      G.vehicles.clear();
      if (G.traffic && G.traffic.clearNear) G.traffic.clearNear({ x: st.x, y: 0, z: st.z }, 80);
      const yaw = st.yaw;
      // the player waits 6 m behind the start (a car spawned onto the player capsule gets
      // pushed / tipped by the depenetration) and is seated instantly below
      G.debug.teleport(st.x - Math.sin(yaw) * 6, st.z - Math.cos(yaw) * 6);
      G.debug.advance(0.1, { render: false });
      G.debug.seedRandom(1400 + Math.round(ang * 100));
      const car = G.vehicles.spawn('sedan', { pos: { x: st.x, z: st.z }, yaw });
      // diagnostics: what the car touched besides the ground (a failure names the obstacle)
      const touched = [];
      const offC = G.physics.onContact ? G.physics.onContact(car.body, (other, c) => {
        if (touched.length < 6 && other && other.type !== 'player') touched.push((other.type || '?') + ':' + (other.kind || (other.def && other.def.id) || '') + '@' + (c && c.impulse ? c.impulse.toFixed(0) : '?'));
      }, { minImpulse: 200 }) : null;
      G.debug.advance(0.6, { render: false });
      const up0 = !car.upsideDown;
      G.player.enterVehicle(car, 0, { instant: true });
      car.body.setLinvel({ x: Math.sin(yaw) * spd, y: 0, z: Math.cos(yaw) * spd }, true);
      let maxVy = 0;
      let minFwd = 99;
      let mounted = false;
      G.input.simulate({ throttle: 0.3 });
      // measure only the kerb: stop once the car has left the sidewalk on the far side (lots,
      // fences and trees beyond it are not the kerb's doing)
      let onWalk = 0;
      let ticks = 0;
      for (let i = 0; i < 90; i++) {
        G.debug.advance(1 / 60, { render: false });
        ticks++;
        const v = car.body.linvel();
        const fwd = v.x * Math.sin(yaw) + v.z * Math.cos(yaw);
        if (v.y > maxVy) maxVy = v.y;
        if (fwd < minFwd) minFwd = fwd;
        const walk = G.world.surfaceAt(car.pos.x, car.pos.z) === 'sidewalk';
        if (walk) {
          mounted = true;
          onWalk++;
        } else if (mounted) break;
        if (onWalk > 24) break;
      }
      G.input.simulate(null);
      if (offC) offC();
      const end = { x: +car.pos.x.toFixed(1), z: +car.pos.z.toFixed(1), surface: G.world.surfaceAt(car.pos.x, car.pos.z) };
      const up = !car.upsideDown;
      G.player.exitVehicle({ instant: true });
      G.vehicles.clear();
      return { ang, spd, maxVy: +maxVy.toFixed(2), minFwd: +minFwd.toFixed(1), mounted, up, up0, touched: touched.join(' '), start: { x: +st.x.toFixed(1), z: +st.z.toFixed(1), yaw: +yaw.toFixed(2) }, end, ticks };
    }, { st: starts[i], ang, spd });
    kb.push(run);
  }
  h.log('kerb ' + JSON.stringify(kb));
  h.assert(kb.every((r) => r.mounted && r.up), 'cars drive up onto the sidewalk over the kerb (' + JSON.stringify(kb) + ')');
  h.assert(kb.every((r) => r.maxVy < 1.6 && r.minFwd > r.spd * 0.4), 'the kerb does not launch or stop the car (' + JSON.stringify(kb) + ')');

  // ---- altitude fog ---------------------------------------------------------------------------
  const fog = await h.evalG((G) => {
    const sp = G.world.spawnPoint;
    const y = G.world.groundAt(sp.x, sp.z);
    const out = {};
    G.debug.cam(sp.x, y + 3, sp.z, sp.x + 100, y + 2, sp.z);
    G.debug.advance(0.2);
    out.low = G.sky.fogReach;
    out.lowFar = G.renderer.camera.far;
    G.debug.cam(sp.x, y + 700, sp.z, sp.x + 1500, y, sp.z);
    G.debug.advance(0.2);
    out.high = G.sky.fogReach;
    out.highFar = G.renderer.camera.far;
    G.debug.camRelease();
    G.debug.advance(0.2);
    out.back = G.sky.fogReach;
    return out;
  });
  h.log('fog ' + JSON.stringify(fog));
  h.assert(fog.high > fog.low * 2 && fog.highFar >= fog.high && Math.abs(fog.back - fog.low) < fog.low * 0.1, 'the far fog opens up with the camera altitude (' + [fog.low, fog.high, fog.highFar, fog.back].map((v) => Math.round(v)).join(' / ') + ')');

  // ---- road plan: no self-crossings, ramps clear of the main line ------------------------------
  const rp = await h.evalG((G) => {
    const R = G.roads;
    const cross = (a, b, c, d) => {
      const d1 = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
      const d2 = (b.x - a.x) * (d.z - a.z) - (b.z - a.z) * (d.x - a.x);
      const d3 = (d.x - c.x) * (a.z - c.z) - (d.z - c.z) * (a.x - c.x);
      const d4 = (d.x - c.x) * (b.z - c.z) - (d.z - c.z) * (b.x - c.x);
      return d1 * d2 < 0 && d3 * d4 < 0;
    };
    const self = [];
    for (const s of R.segments) {
      const P = s.points;
      for (let i = 0; i + 1 < P.length; i++) {
        for (let j = i + 2; j + 1 < P.length; j++) {
          if (cross(P[i], P[i + 1], P[j], P[j + 1]) && Math.abs(P[i].y - P[j].y) < 7) self.push([s.id, s.name || s.type, Math.round(P[i].x), Math.round(P[i].z)]);
        }
      }
    }
    const C = 64;
    const grid = new Map();
    R.segments.forEach((s) => {
      for (let i = 0; i + 1 < s.points.length; i++) {
        const a = s.points[i];
        const b = s.points[i + 1];
        const k = Math.floor((a.x + b.x) / 2 / C) * 100003 + Math.floor((a.z + b.z) / 2 / C);
        let l = grid.get(k);
        if (!l) grid.set(k, (l = []));
        l.push([s, i]);
      }
    });
    const ramp = [];
    const seen = new Set();
    for (const [k, l] of grid) {
      const near = [];
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const m = grid.get(k + dx * 100003 + dz);
        if (m) near.push(...m);
      }
      for (const [s, i] of l) {
        for (const [t, j] of near) {
          if (t.id <= s.id || !!s.ramp === !!t.ramp) continue;
          const main = s.ramp ? t : s;
          if (main.type !== 'expressway') continue;
          if (s.a === t.a || s.a === t.b || s.b === t.a || s.b === t.b) continue;
          if (!cross(s.points[i], s.points[i + 1], t.points[j], t.points[j + 1])) continue;
          const key = s.id + ':' + t.id;
          if (seen.has(key)) continue;
          seen.add(key);
          ramp.push([s.id, t.id, Math.round(s.points[i].x), Math.round(s.points[i].z)]);
        }
      }
    }
    return { self, ramp, ramps: R.segments.filter((s) => s.ramp).length };
  });
  h.log('road plan ' + JSON.stringify({ self: rp.self.length, ramp: rp.ramp.length, ramps: rp.ramps }));
  h.assert(rp.self.length === 0, 'no road crosses itself (' + JSON.stringify(rp.self.slice(0, 4)) + ')');
  h.assert(rp.ramps > 0 && rp.ramp.length === 0, 'interchange ramps never cross the expressway main line (' + JSON.stringify(rp.ramp.slice(0, 4)) + ')');

  await h.evalG((G) => {
    G.vehicles.clear();
    G.debug.seedRandom(null);
    const sp = G.world.spawnPoint;
    G.debug.teleport(sp.x, sp.z);
    G.player.teleport(sp.x, NaN, sp.z, sp.yaw);
  });
};
