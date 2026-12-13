// World slice scenario: G.world / G.roads / G.chunks contract, terrain + sidewalk colliders vs.
// the height queries, lane graph validity, path finding, lots, chunk streaming, sky / weather /
// water state. Takes three screenshots (shots/world-city, world-bird, world-night).

export const timeout = 600;

export default async (page, h) => {
  // scenarios share one page: start from the spawn point
  await h.evalG((G) => {
    G.debug.teleport(G.world.spawnPoint.x, G.world.spawnPoint.z);
  });

  // ---- API surface ---------------------------------------------------------------------------
  const api = await h.evalG((G) => {
    const missing = [];
    const need = (obj, name, list) => {
      for (const k of list) if (obj[k] === undefined || obj[k] === null) missing.push(name + '.' + k);
    };
    need(G.world, 'world', ['heightAt', 'normalAt', 'groundAt', 'isWater', 'waterLevelAt', 'biomeAt', 'districtAt', 'surfaceAt', 'districts', 'pois',
      'poisNear', 'nearestPoi', 'lotsInChunk', 'randomLandPoint', 'spawnPoint', 'mapImage', 'worldToMap', 'mapToWorld', 'inBounds']);
    need(G.roads, 'roads', ['nodes', 'segments', 'lanes', 'lanePoint', 'nearestLane', 'randomLaneNear', 'nearestSegment', 'isOnRoad', 'roadInfoAt',
      'findPath', 'signalState', 'intersections', 'sidewalkGraph', 'nearestSidewalk', 'randomSidewalkNear', 'walkPath', 'parkingSpots']);
    need(G.chunks, 'chunks', ['registerProvider', 'get', 'at', 'forEachLoaded', 'loadedCount', 'ensureLoadedAround', 'isReady']);
    need(G.sky, 'sky', ['sunDir', 'sunLight', 'isNight', 'ambient', 'setHour']);
    need(G.weather, 'weather', ['current', 'set', 'wetness', 'windDir', 'windSpeed', 'rainIntensity']);
    need(G.water, 'water', ['heightAt', 'isUnderwater']);
    const w = G.world;
    const sp = w.spawnPoint;
    const types = {};
    for (const p of w.pois) types[p.type] = (types[p.type] || 0) + 1;
    const map = w.mapImage;
    const m = w.worldToMap(1234, -567);
    const back = w.mapToWorld(m.u, m.v);
    const ctx = map.getContext('2d');
    const px = (x, z) => {
      const q = w.worldToMap(x, z);
      const d = ctx.getImageData(Math.floor(q.u * map.width), Math.floor(q.v * map.height), 1, 1).data;
      return [d[0], d[1], d[2]];
    };
    const home = w.nearestPoi(sp.x, sp.z, 'safehouse');
    const chunk = G.chunks.at(sp.x, sp.z);
    // probes: the middle of a downtown arterial, the centre of a big downtown lot
    const art = G.roads.segments.find((sg) => sg.type === 'arterial' && !sg.bridge && !sg.ramp && sg.length > 80 && Math.hypot(sg.points[0].x, sg.points[0].z) < 900);
    const P = art.points[art.points.length >> 1];
    const big = w.lots.filter((l) => l.district === 'central' && l.w >= 24 && l.d >= 24)[0];
    return {
      missing,
      districts: w.districts.map((d) => d.id + ':' + d.name),
      types,
      lots: w.lots.length,
      spawn: sp,
      spawnSurface: w.surfaceAt(sp.x, sp.z),
      spawnGround: w.groundAt(sp.x, sp.z),
      homeDist: Math.hypot(home.x - sp.x, home.z - sp.z),
      poiShape: w.pois.every((p) => typeof p.id === 'string' && typeof p.name === 'string' && Number.isFinite(p.x + p.y + p.z + p.yaw) && 'lot' in p && 'district' in p && !!p.data),
      near: w.poisNear(0, 0, 300).length,
      nearHospital: w.poisNear(0, 0, 5000, 'hospital').length,
      map: { w: map.width, h: map.height, canvas: map instanceof HTMLCanvasElement },
      mapRound: Math.hypot(back.x - 1234, back.z + 567),
      seaPx: px(7000, 7000),
      landPx: ((pts) => { for (const [x, z] of pts) if (!G.roads.nearestSegment(x, z, 60) && !w.lotAt(x, z) && !w.isWater(x, z)) return px(x, z); return [0, 0, 0]; })([[-1600, -4800], [-4700, -4700], [3200, -3100], [-2600, -1900], [1500, 1500]]),
      roadPx: px(P.x, P.z),
      inBounds: w.inBounds(0, 0) && !w.inBounds(9000, 0),
      biomes: { city: w.biomeAt(big.cx, big.cz), sea: w.biomeAt(6000, 0), hills: w.biomeAt(1500, 1500) },
      surfaces: { road: w.surfaceAt(P.x, P.z), sea: w.surfaceAt(6000, 0) },
      water: { sea: w.isWater(6000, 0), land: w.isWater(100, 100), lvlSea: w.waterLevelAt(6000, 0), lvlLand: w.waterLevelAt(100, 100) === -Infinity },
      district: { centre: w.districtAt(0, 0) && w.districtAt(0, 0).id, sea: w.districtAt(7000, 0) },
      normalUp: w.normalAt(big.cx, big.cz).y,
      size: w.size,
      chunkFields: chunk ? ['cx', 'cz', 'x0', 'z0', 'x1', 'z1', 'centerX', 'centerZ', 'seed', 'lod', 'physics', 'group', 'data'].filter((k) => chunk[k] === undefined) : ['(no chunk)'],
      chunkIndex: chunk ? [chunk.cx, chunk.cz, Math.floor((sp.x + 8192) / 256), Math.floor((sp.z + 8192) / 256)] : [],
      ready: G.chunks.isReady(sp.x, sp.z),
      providers: G.chunks.providers.map((p) => p.name),
    };
  });
  h.assert(api.missing.length === 0, 'world API complete (missing: ' + api.missing.join(', ') + ')');
  // the world bake (roads + lots + districts recorded at build time) is what makes the island
  // load fast: a stale one is left out by the build — `npm run bake` records it again
  const bake = await h.evalG((G) => ({ info: (G.world.genInfo && G.world.genInfo.bake) || null, off: /[?&](bake=0|seed=)/.test(location.search) }));
  h.assert(bake.off || (bake.info && bake.info.used && bake.info.net && bake.info.lots && bake.info.district),
    'world bake restored (' + JSON.stringify(bake.info) + ') — if stale: npm run bake');
  h.assert(api.districts.length >= 4, 'districts: ' + api.districts.join(' '));
  for (const t of ['safehouse', 'hospital', 'police_station', 'gun_shop', 'clothing_shop', 'convenience_store', 'car_dealer', 'mod_garage', 'gas_station', 'atm', 'restaurant', 'parking']) {
    h.assert(api.types[t] >= 1, 'POI type "' + t + '" exists');
  }
  h.assert(api.types.safehouse >= 8, 'at least 8 safehouses (' + api.types.safehouse + ')');
  h.assert(api.poiShape, 'POIs have the contract shape');
  h.assert(api.near > 3 && api.nearHospital >= 1, 'poisNear works');
  h.assert(api.spawnSurface === 'sidewalk' && api.homeDist < 40, 'spawn point is on the sidewalk by the first safehouse (' + api.spawnSurface + ', ' + api.homeDist.toFixed(1) + ' m)');
  h.assertNear(api.spawn.y, api.spawnGround, 1e-6, 'spawnPoint.y is the ground height');
  h.assert(api.map.canvas && api.map.w >= 1024 && api.map.h >= 1024, 'mapImage is a canvas ≥ 1024²');
  h.assert(api.mapRound < 1e-6, 'worldToMap / mapToWorld round trip');
  h.assert(api.seaPx[2] > api.seaPx[0] + 30 && api.landPx[1] > api.landPx[2], 'map shows sea and land (' + api.seaPx + ' / ' + api.landPx + ')');
  h.assert(api.roadPx[0] > 200 && api.roadPx[1] > 180, 'map shows roads (' + api.roadPx + ')');
  h.assert(api.inBounds, 'inBounds');
  h.assert(api.biomes.city === 'urban' && api.biomes.sea === 'ocean', 'biomeAt (' + JSON.stringify(api.biomes) + ')');
  h.assert(api.surfaces.road === 'road' && api.surfaces.sea === 'water', 'surfaceAt (' + JSON.stringify(api.surfaces) + ')');
  h.assert(api.water.sea && !api.water.land && api.water.lvlSea === 0 && api.water.lvlLand === true, 'isWater / waterLevelAt (' + JSON.stringify(api.water) + ')');
  h.assert(api.district.centre === 'central' && api.district.sea === null, 'districtAt');
  h.assert(api.normalUp > 0.999 && api.size === 16384, 'normalAt on a flat lot, WORLD_SIZE');
  h.assert(api.chunkFields.length === 0, 'chunk fields (missing: ' + api.chunkFields.join(', ') + ')');
  h.assert(api.chunkIndex[0] === api.chunkIndex[2] && api.chunkIndex[1] === api.chunkIndex[3], 'chunk index convention');
  h.assert(api.ready, 'spawn chunk is ready (LOD 0 + physics)');
  h.assert(api.providers.includes('terrain') && api.providers.includes('roadmesh'), 'terrain + roadmesh providers registered (' + api.providers + ')');
  h.log('lots ' + api.lots + ', POIs ' + Object.values(api.types).reduce((a, b) => a + b, 0) + ', districts ' + api.districts.join(' '));

  // ---- stunt jumps: the landing zone (11–55 m past the POI, beyond the lip) never drops more
  // than about 7 m below the ramp base (pois.js JUMP_DROP) and has no wall of ground ahead ----------
  const jumps = await h.evalG((G) => {
    const W = G.world;
    const out = { n: 0, maxDrop: 0, maxRise: -99, bad: [] };
    for (const p of W.poisOfType('stunt_jump')) {
      const dx = Math.sin(p.yaw);
      const dz = Math.cos(p.yaw);
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = 11; t <= 55; t += 4) {
        const y = W.heightAt(p.x + dx * t, p.z + dz * t);
        if (y < lo) lo = y;
        if (y > hi) hi = y;
        for (const o of [-6, 0, 6]) {
          const b = G.buildings.at(p.x + dx * t + dz * o, p.z + dz * t - dx * o);
          if (b && out.bad.length < 6) out.bad.push(p.name + ' building ' + b.type + ' at ' + t + ' m');
        }
      }
      out.n++;
      const drop = p.y - lo;
      const rise = hi - p.y;
      if (drop > out.maxDrop) out.maxDrop = drop;
      if (rise > out.maxRise) out.maxRise = rise;
      if ((drop > 8 || rise > 2.5) && out.bad.length < 6) out.bad.push(p.name + ' drop ' + drop.toFixed(1) + ' rise ' + rise.toFixed(1));
    }
    return out;
  });
  h.assert(jumps.n >= 20 && jumps.bad.length === 0, 'stunt jump landings: drop ≤ 8 m, no rise ahead, no building in the flight path (' + jumps.n + ' jumps, max drop ' + jumps.maxDrop.toFixed(1) + ', max rise ' + jumps.maxRise.toFixed(1) + '; ' + jumps.bad.join('; ') + ')');

  // ---- road graph ----------------------------------------------------------------------------
  const roads = await h.evalG((G) => {
    const R = G.roads;
    const W = G.world;
    const res = { lanes: R.lanes.length, segments: R.segments.length, nodes: R.nodes.length, intersections: R.intersections.length };
    let noNext = 0;
    let noPrev = 0;
    let badLink = 0;
    let wrongSide = 0;
    let badShape = 0;
    let turnsOk = true;
    for (const lane of R.lanes) {
      if (!(lane.length > 1) || lane.points.length < 2 || !Number.isFinite(lane.speedLimit) || !lane.segment || (lane.dir !== 1 && lane.dir !== -1)) badShape++;
      const end = R.nodes[lane.to];
      // dead ends turn around (U-turn); everything else must continue somewhere
      if (lane.next.length === 0) noNext++;
      if (lane.prev.length === 0) noPrev++;
      for (const id of lane.next) {
        const n = R.lanes[id];
        if (!n || n.from !== lane.to || n.prev.indexOf(lane.id) < 0) badLink++;
        const a = R.lanePoint(lane, lane.length);
        const b = R.lanePoint(n, 0);
        // both ends lie on the junction boundary (≤ node.radius from the node)
        if (Math.hypot(a.x - b.x, a.z - b.z) > 2 * Math.max(20, end.radius || 0) + 8) badLink++;
      }
      // a real intersection offers every manoeuvre from the carriageway as a whole
      if (end.arms.length >= 3 && lane.index === 0) {
        const seg = lane.segment;
        const all = new Set();
        for (const l of lane.dir > 0 ? seg.lanesFwd : seg.lanesBack) for (const id of l.next) all.add(R.lanes[id].segment.id);
        // every other arm that can be driven away from (one-way roads into the node cannot)
        let exits = 0;
        for (const a of end.arms) if (a.segment !== seg && (a.atA ? a.segment.lanesFwd : a.segment.lanesBack).length > 0) exits++;
        if (all.size !== exits) {
          turnsOk = false;
          res.badTurn = res.badTurn || { node: end.id, arms: end.arms.length, exits, got: all.size };
        }
      }
      // left-hand traffic: dir +1 lanes lie on the left of a → b (negative lateral)
      const p = R.lanePoint(lane, lane.length * 0.5);
      const info = R.roadInfoAt(p.x, p.z, p.y);
      // one-way carriageways are centred; at grade separations the other road may answer; a
      // very short segment's lane midpoint can lie inside a junction polygon (no side there)
      if (!info) wrongSide++;
      else if (info.segment === lane.segment && !info.node && !lane.segment.oneWay && (lane.dir > 0 ? info.lateral >= 0 : info.lateral <= 0)) wrongSide++;
      const seg = lane.segment;
      const ax = seg.b.x - seg.a.x;
      const az = seg.b.z - seg.a.z;
      const mid = lane.points[lane.points.length >> 1];
      const first = lane.points[0];
      if (seg.points.length === 2 && !seg.oneWay && ((mid.x - seg.a.x) * az - (mid.z - seg.a.z) * ax) * lane.dir <= 0) wrongSide++;
      if (seg.points.length === 2 && ((lane.points[lane.points.length - 1].x - first.x) * ax + (lane.points[lane.points.length - 1].z - first.z) * az) * lane.dir <= 0) wrongSide++;
    }
    Object.assign(res, { noNext, noPrev, badLink, wrongSide, badShape, turnsOk });

    // path finding between random lane positions (seeded LCG: deterministic)
    let s = 987654321;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    let failed = 0;
    let offRoad = 0;
    let points = 0;
    let jumps = 0;
    let endsOff = 0;
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      const a = R.lanes[Math.floor(rnd() * R.lanes.length)];
      const b = R.lanes[Math.floor(rnd() * R.lanes.length)];
      const pa = R.lanePoint(a, rnd() * a.length);
      const pb = R.lanePoint(b, rnd() * b.length);
      const path = R.findPath(pa.x, pa.z, pb.x, pb.z);
      if (!path || !(path.length >= 0) || path.points.length < 1 || path.lanes.length < 1) {
        failed++;
        continue;
      }
      const p0 = path.points[0];
      const p1 = path.points[path.points.length - 1];
      if (Math.hypot(p0.x - pa.x, p0.z - pa.z) > 1 || Math.hypot(p1.x - pb.x, p1.z - pb.z) > 1) endsOff++;
      const direct = Math.hypot(pa.x - pb.x, pa.z - pb.z);
      if (direct > 300) worst = Math.max(worst, path.length / direct);
      for (let k = 0; k < path.points.length; k++) {
        points++;
        if (!R.isOnRoad(path.points[k].x, path.points[k].z)) offRoad++;
        if (k > 0 && Math.hypot(path.points[k].x - path.points[k - 1].x, path.points[k].z - path.points[k - 1].z) > 60) jumps++;
      }
    }
    Object.assign(res, { failed, offRoad, points, jumps, endsOff, worst });
    // far apart: city centre → the pier at the end of the rural road (ムゲン湾)
    const beach = W.nearestPoi(2600, -1000, 'pier');
    const long = R.findPath(-300, 20, beach.x, beach.z);
    res.long = long ? { length: long.length, lanes: long.lanes.length } : null;

    // pedestrians
    const E = R.sidewalkGraph.edges;
    // pedestrians walk within the city: pairs of sidewalk points ≤ 1.2 km apart in the central
    // districts (sidewalks are not continuous along rural roads / expressways)
    const cityE = E.filter((e) => Math.hypot(e.points[0].x, e.points[0].z) < 1600);
    let walkFailed = 0;
    let offWalk = 0;
    let walkPts = 0;
    let walkTried = 0;
    for (let i = 0; i < 200 && walkTried < 40; i++) {
      const a = cityE[Math.floor(rnd() * cityE.length)];
      const b = cityE[Math.floor(rnd() * cityE.length)];
      const pa = R.sidewalkPoint(a, rnd() * a.length);
      const pb = R.sidewalkPoint(b, rnd() * b.length);
      if (Math.hypot(pa.x - pb.x, pa.z - pb.z) > 1200) continue;
      walkTried++;
      const path = R.walkPath(pa.x, pa.z, pb.x, pb.z);
      if (!path || path.points.length < 1) {
        walkFailed++;
        continue;
      }
      for (const p of path.points) {
        walkPts++;
        const surf = W.surfaceAt(p.x, p.z);
        if (surf !== 'sidewalk' && surf !== 'road' && R.corridorAt(p.x, p.z, undefined, p.y).kind === 0) offWalk++;
      }
    }
    Object.assign(res, { walkFailed, offWalk, walkPts, crosswalks: E.filter((e) => e.type === 'crosswalk').length });
    const ns = R.nearestSidewalk(W.spawnPoint.x, W.spawnPoint.z, 20);
    res.nearSidewalk = ns ? ns.dist : -1;
    const nl = R.nearestLane(W.spawnPoint.x, W.spawnPoint.z, 30);
    res.nearLane = nl ? { dist: nl.dist, hasLane: !!nl.lane, s: nl.s } : null;
    const art = R.segments.find((sg) => sg.type === 'arterial' && !sg.bridge && !sg.ramp && sg.length > 80 && Math.hypot(sg.points[0].x, sg.points[0].z) < 900);
    const P = art.points[art.points.length >> 1];
    const big = W.lots.filter((l) => l.district === 'central' && l.w >= 24 && l.d >= 24)[0];
    const nseg = R.nearestSegment(P.x, P.z, 30);
    res.nearSeg = nseg ? { dist: nseg.dist, t: nseg.t, type: nseg.segment.type } : null;
    const rl = R.randomLaneNear(0, 0, 60, 200, rnd);
    res.randomLane = rl ? Math.hypot(rl.x, rl.z) : -1;
    const rs = R.randomSidewalkNear(0, 0, 30, 150, rnd);
    res.randomSidewalk = rs ? Math.hypot(rs.x, rs.z) : -1;
    res.onRoad = [R.isOnRoad(P.x, P.z), R.isOnRoad(big.cx, big.cz), R.roadInfoAt(P.x, P.z) && R.roadInfoAt(P.x, P.z).type];
    // signals cycle with game time
    const sig = R.intersections.find((n) => n.signal);
    res.signals = R.intersections.filter((n) => n.signal).length;
    const seen = new Set();
    let conflict = 0;
    for (let i = 0; i < 45; i++) {
      const states = sig.arms.map((a) => R.signalState(sig, a.segment));
      seen.add(states[0]);
      // never green on two crossing roads at once
      const g0 = sig.arms.some((a, k) => a.group === 0 && states[k] !== 'red');
      const g1 = sig.arms.some((a, k) => a.group === 1 && states[k] !== 'red');
      if (g0 && g1) conflict++;
      G.debug.advance(1, { render: false });
    }
    res.signalStates = [...seen].sort().join(',');
    res.signalConflict = conflict;
    res.noSignal = R.signalState(R.nodes.find((n) => !n.signal), R.segments[0]);
    // parking
    let spots = 0;
    let bad = 0;
    for (let cx = 29; cx <= 34; cx++) {
      for (let cz = 29; cz <= 34; cz++) {
        for (const sp of R.parkingSpots(cx, cz)) {
          spots++;
          if (!Number.isFinite(sp.x + sp.y + sp.z + sp.yaw)) bad++;
          if (sp.kind === 'roadside' && !R.isOnRoad(sp.x, sp.z)) bad++;
          if (Math.floor((sp.x + 8192) / 256) !== cx || Math.floor((sp.z + 8192) / 256) !== cz) bad++;
        }
      }
    }
    res.parking = { spots, bad };
    return res;
  });
  h.log('roads: ' + roads.nodes + ' nodes, ' + roads.segments + ' segments, ' + roads.lanes + ' lanes, ' + roads.intersections + ' intersections, ' + roads.signals + ' signals, ' + roads.crosswalks + ' crosswalks, ' + roads.parking.spots + ' parking spots');
  h.assert(roads.intersections >= 60 && roads.lanes >= 300, 'street grid has intersections and lanes');
  h.assert(roads.badShape === 0, 'lanes have the contract shape');
  h.assert(roads.noNext === 0 && roads.noPrev === 0, 'every lane has next and prev (' + roads.noNext + ' / ' + roads.noPrev + ' without)');
  h.assert(roads.badLink === 0, 'lane links join at the same node (' + roads.badLink + ' bad)');
  h.assert(roads.turnsOk, 'every intersection approach reaches all other arms (' + JSON.stringify(roads.badTurn || null) + ')');
  h.assert(roads.wrongSide === 0, 'left-hand traffic: lanes are on the correct side (' + roads.wrongSide + ' wrong)');
  h.assert(roads.failed === 0 && roads.endsOff === 0, 'findPath connects random points (' + roads.failed + ' failed, ' + roads.endsOff + ' wrong ends)');
  h.assert(roads.jumps === 0 && roads.offRoad <= roads.points * 0.02, 'paths stay on the road (' + roads.offRoad + ' / ' + roads.points + ' off, ' + roads.jumps + ' jumps)');
  // fastest (not shortest) routes on an island with bays, ridges and expressway detours
  h.assert(roads.worst < 8, 'paths are reasonably direct (worst ratio ' + roads.worst.toFixed(2) + ')');
  h.assert(roads.long && roads.long.length > 2500 && roads.long.lanes >= 5, 'long path from the city to the beach (' + JSON.stringify(roads.long) + ')');
  h.assert(roads.walkFailed <= 1 && roads.offWalk <= roads.walkPts * 0.01, 'walkPath stays on sidewalks / crosswalks (' + roads.walkFailed + ' failed, ' + roads.offWalk + ' / ' + roads.walkPts + ' off)');
  h.assert(roads.nearSidewalk >= 0 && roads.nearSidewalk < 2, 'nearestSidewalk at the spawn point (' + roads.nearSidewalk + ')');
  h.assert(roads.nearLane && roads.nearLane.hasLane && roads.nearLane.dist < 12, 'nearestLane at the spawn point');
  h.assert(roads.nearSeg && roads.nearSeg.dist < 0.01 && roads.nearSeg.type === 'arterial', 'nearestSegment (' + JSON.stringify(roads.nearSeg) + ')');
  h.assert(roads.randomLane >= 59 && roads.randomLane <= 201, 'randomLaneNear respects the radius (' + roads.randomLane + ')');
  h.assert(roads.randomSidewalk >= 29 && roads.randomSidewalk <= 151, 'randomSidewalkNear respects the radius (' + roads.randomSidewalk + ')');
  h.assert(roads.onRoad[0] === true && roads.onRoad[1] === false && roads.onRoad[2] === 'arterial', 'isOnRoad / roadInfoAt');
  h.assert(roads.signals >= 10 && roads.signalStates === 'green,red,yellow' && roads.signalConflict === 0, 'signals cycle without conflicts (' + roads.signalStates + ', ' + roads.signalConflict + ')');
  h.assert(roads.noSignal === 'none', 'unsignalled node → none');
  h.assert(roads.parking.spots > 100 && roads.parking.bad === 0, 'parking spots are valid (' + JSON.stringify(roads.parking) + ')');

  // ---- lots ----------------------------------------------------------------------------------
  const lots = await h.evalG((G) => {
    const W = G.world;
    const R = G.roads;
    let onRoad = 0;
    let inOther = 0;
    let badY = 0;
    let edgeY = 0;
    let worstEdge = 0;
    let edgeN = 0;
    let exactN = 0;
    let badShape = 0;
    let inChunk = 0;
    const zones = {};
    const corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
    const ZONES = ['commercial', 'office', 'residential', 'house', 'industrial', 'park', 'plaza', 'parking', 'special', 'farm'];
    for (const lot of W.lots) {
      zones[lot.zone] = (zones[lot.zone] || 0) + 1;
      if (ZONES.indexOf(lot.zone) < 0 || !Number.isFinite(lot.cx + lot.cz + lot.y + lot.w + lot.d + lot.yaw + lot.frontYaw + lot.seed) || typeof lot.district !== 'string' || !lot.kind) badShape++;
      if (W.lotsInChunk(Math.floor((lot.cx + 8192) / 256), Math.floor((lot.cz + 8192) / 256)).indexOf(lot) >= 0) inChunk++;
      for (let i = 0; i <= 6; i++) {
        for (let j = 0; j <= 6; j++) {
          const p = W.lotToWorld(lot, (i / 6 - 0.5) * lot.w, (j / 6 - 0.5) * lot.d);
          if (R.corridorAt(p.x, p.z, corr).kind !== 0) onRoad++;
          const other = W.lotAt(p.x, p.z);
          if (i > 0 && i < 6 && j > 0 && j < 6 && other !== lot) inOther++;
          const dy = Math.abs(W.heightAt(p.x, p.z) - lot.y);
          // ≥ 6 m inside the lot every lattice vertex around the sample is inside the pad
          const lx = Math.abs(i / 6 - 0.5) * lot.w;
          const lz = Math.abs(j / 6 - 0.5) * lot.d;
          if (lx <= lot.w * 0.5 - 6 && lz <= lot.d * 0.5 - 6) {
            exactN++;
            if (dy > 0.05) badY++;
          } else {
            edgeN++;
            worstEdge = Math.max(worstEdge, dy);
            if (dy > 0.6) edgeY++;
          }
        }
      }
    }
    const poiLots = W.pois.filter((p) => p.lot).every((p) => p.lot.poi === p);
    return { count: W.lots.length, onRoad, inOther, badY, edgeY, edgeN, worstEdge, exactN, badShape, inChunk, zones, poiLots };
  });
  h.assert(lots.count > 200, 'lots exist (' + lots.count + ')');
  h.assert(lots.badShape === 0 && lots.inChunk === lots.count, 'lots have the contract shape and are indexed by chunk');
  h.assert(lots.onRoad === 0, 'lots never overlap roads / sidewalks (' + lots.onRoad + ' samples)');
  h.assert(lots.inOther === 0, 'lots never overlap each other (' + lots.inOther + ' samples)');
  h.assert(lots.badY === 0 && lots.exactN > 1000, 'heightAt inside a lot equals lot.y (' + lots.badY + ' of ' + lots.exactN + ' samples off)');
  // the terrain lattice is 4 m: at a lot edge next to a road / lot at another height (hills) the
  // step becomes a short bank
  h.assert(lots.edgeY < lots.edgeN * 0.02, 'lot edges stay close to lot.y (' + lots.edgeY + ' of ' + lots.edgeN + ' samples > 0.6 m, worst ' + lots.worstEdge.toFixed(2) + ' m)');
  h.assert(lots.poiLots && lots.zones.park >= 1 && lots.zones.parking >= 1, 'POI lots are linked both ways; park + parking lots exist (' + JSON.stringify(lots.zones) + ')');

  // ---- terrain / sidewalk colliders vs. height queries ------------------------------------------
  const col = await h.evalG((G) => {
    const W = G.world;
    const P = G.physics;
    const down = { x: 0, y: -1, z: 0 };
    let s = 424242;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const probe = (cx, cz, radius, useGround) => {
      G.debug.teleport(cx, cz);
      let worst = 0;
      let misses = 0;
      let n = 0;
      let minH = Infinity;
      let maxH = -Infinity;
      for (let tries = 0; n < 50 && tries < 2000; tries++) {
        const x = cx + (rnd() * 2 - 1) * radius;
        const z = cz + (rnd() * 2 - 1) * radius;
        let want;
        if (useGround) {
          // skip points next to a curb (a 15 cm step within the sample's neighbourhood)
          want = W.groundAt(x, z);
          const e = 0.3;
          if (Math.abs(W.groundAt(x + e, z) - want) > 0.01 || Math.abs(W.groundAt(x - e, z) - want) > 0.01 || Math.abs(W.groundAt(x, z + e) - want) > 0.01 || Math.abs(W.groundAt(x, z - e) - want) > 0.01) continue;
        } else {
          if (G.roads.corridorAt(x, z).kind === 2) continue;
          want = W.heightAt(x, z);
          // raised road furniture (arterial medians) stands 15 cm above the terrain
          if (Math.abs(W.groundAt(x, z) - want) > 0.01) continue;
        }
        n++;
        minH = Math.min(minH, want);
        maxH = Math.max(maxH, want);
        const hit = P.raycast({ x, y: want + 50, z }, down, 200, { groups: P.GROUPS.TERRAIN });
        if (!hit) {
          misses++;
          continue;
        }
        worst = Math.max(worst, Math.abs(hit.point.y - want));
      }
      return { n, worst, misses, minH, maxH, ready: G.chunks.isReady(cx, cz) };
    };
    const res = {};
    res.hills = probe(600, -2200, 110, false);
    res.rural = probe(1250, -440, 90, false);
    res.coast = probe(0, 2960, 100, false);
    res.city = probe(-110, -110, 90, true);
    // sidewalks are 15 cm above the road, both in the query and in the colliders
    const sw = G.roads.sidewalkGraph.edges.find((e) => e.type === 'sidewalk' && Math.hypot(e.points[0].x + 110, e.points[0].z + 110) < 80);
    const sp = G.roads.sidewalkPoint(sw, sw.length * 0.5);
    const hit = P.raycast({ x: sp.x, y: 30, z: sp.z }, down, 100, { groups: P.GROUPS.TERRAIN });
    res.sidewalk = { ground: W.groundAt(sp.x, sp.z), height: W.heightAt(sp.x, sp.z), ray: hit ? hit.point.y : null, surface: W.surfaceAt(sp.x, sp.z), curb: G.roads.curbHeight };
    const st = P.stats();
    res.colliders = st.colliders;
    res.physicsChunks = G.chunks.physicsCount;
    return res;
  });
  for (const k of ['hills', 'rural', 'coast', 'city']) {
    const r = col[k];
    h.assert(r.ready && r.n === 50 && r.misses === 0, k + ': 50 ray casts hit the ground colliders (' + JSON.stringify(r) + ')');
    h.assert(r.worst < 0.05, k + ': collider height equals the height query within 5 cm (worst ' + r.worst.toFixed(4) + ' m, heights ' + r.minH.toFixed(1) + '..' + r.maxH.toFixed(1) + ')');
  }
  h.assert(col.hills.maxH - col.hills.minH > 3, 'the hill probe covers real relief (' + col.hills.minH.toFixed(1) + '..' + col.hills.maxH.toFixed(1) + ')');
  h.assert(col.sidewalk.surface === 'sidewalk' && Math.abs(col.sidewalk.ground - col.sidewalk.height - col.sidewalk.curb) < 1e-3 && col.sidewalk.ray !== null && Math.abs(col.sidewalk.ray - col.sidewalk.ground) < 0.02,
    'sidewalks are raised by the curb height in groundAt and in the collider (' + JSON.stringify(col.sidewalk) + ')');
  h.log('colliders ' + col.colliders + ', physics chunks ' + col.physicsChunks + ', worst height error ' + Math.max(col.hills.worst, col.rural.worst, col.coast.worst, col.city.worst).toFixed(4) + ' m');

  // ---- chunk streaming -----------------------------------------------------------------------
  const stream = await h.evalG((G) => {
    const C = G.chunks;
    const res = { visits: [] };
    let lodEvents = 0;
    let physEvents = 0;
    const off1 = G.events.on('chunk:lod', (e) => {
      if (e.chunk && typeof e.lod === 'number' && typeof e.prevLod === 'number') lodEvents++;
    });
    const off2 = G.events.on('chunk:physics', (e) => {
      if (e.chunk && typeof e.active === 'boolean') physEvents++;
    });
    // a provider registered late is brought up to date and unloaded symmetrically
    const probe = { name: 'smoke_probe', order: 90, live: 0, phys: 0, calls: 0, bad: 0 };
    probe.setLOD = function* (chunk, lod, prev) {
      probe.calls++;
      yield;
      const d = chunk.data.smoke_probe || (chunk.data.smoke_probe = { lod: -1, phys: false });
      if (d.lod !== prev && !(d.lod === -1 && prev === -1)) probe.bad++;
      if (d.lod < 0 && lod >= 0) probe.live++;
      if (d.lod >= 0 && lod < 0) probe.live--;
      d.lod = lod;
    };
    probe.setPhysics = (chunk, active) => {
      const d = chunk.data.smoke_probe || (chunk.data.smoke_probe = { lod: -1, phys: false });
      if (active && d.lod !== 0) probe.bad++;
      if (d.phys === active) probe.bad++;
      d.phys = active;
      probe.phys += active ? 1 : -1;
    };
    C.registerProvider(probe);
    G.debug.settle();
    res.lateLoaded = probe.live === C.loadedCount;
    res.latePhysics = probe.phys === C.physicsCount;

    // 12 places across the island, toured twice: the first tour warms caches / lazy GPU uploads
    // of persistent objects, the second must end in exactly the state the first ended in
    const tour = [[6000, 6000], [0, 0], [1500, -700], [-2600, 400], [150, -2950], [-4400, -250], [3200, -3100],
      [-1480, -5780], [4000, 1420], [1500, 6000], [-2300, -2150], [5550, -820], [6000, 6000], [0, 0]];
    const places = tour.concat(tour);
    for (const [x, z] of places) {
      G.debug.teleport(x, z);
      G.debug.advance(0.2, { render: true });
      let lod0 = 0;
      let meshes = 0;
      C.forEachLoaded((c) => {
        if (c.lod === 0) lod0++;
        meshes += c.group.children.length;
      });
      const info = G.renderer.info();
      res.visits.push({
        x, z, loaded: C.loadedCount, pending: C.pendingCount, physics: C.physicsCount, lod0, meshes,
        ready: C.isReady(x, z), at: !!C.at(x, z) && C.at(x, z).lod === 0, geometries: info.geometries,
        probeLive: probe.live, probePhys: probe.phys, colliders: G.physics.stats().colliders, jobs: G.jobs.pending,
      });
    }
    res.probeBad = probe.bad;
    res.unregistered = C.unregisterProvider('smoke_probe');
    res.probeAfter = [probe.live, probe.phys];
    off1();
    off2();
    res.lodEvents = lodEvents;
    res.physEvents = physEvents;
    res.radii = Object.assign({}, C.radii);
    res.outside = C.at(99999, 0);
    return res;
  });
  const first = stream.visits[13];
  const last = stream.visits[stream.visits.length - 1];
  const ring = (r) => Math.ceil((Math.PI * (r + 310) * (r + 310)) / 65536 * 1.1);
  for (const v of stream.visits) {
    h.assert(v.ready && v.at && v.pending === 0 && v.jobs === 0, 'teleport to ' + v.x + ',' + v.z + ' leaves the chunk ready and nothing pending (' + JSON.stringify(v) + ')');
    h.assert(v.loaded > 0 && v.loaded <= ring(stream.radii.lod2), 'loadedCount is bounded at ' + v.x + ',' + v.z + ' (' + v.loaded + ' ≤ ' + ring(stream.radii.lod2) + ')');
    h.assert(v.physics >= 1 && v.physics <= ring(stream.radii.physics) && v.lod0 <= ring(stream.radii.lod0), 'physics / LOD 0 rings are bounded (' + v.physics + ' / ' + v.lod0 + ')');
    h.assert(v.probeLive === v.loaded && v.probePhys === v.physics, 'providers see every load / unload (' + v.probeLive + ' vs ' + v.loaded + ', ' + v.probePhys + ' vs ' + v.physics + ')');
  }
  h.assert(stream.lateLoaded && stream.latePhysics, 'a late provider is brought up to date');
  h.assert(stream.probeBad === 0, 'provider calls are consistent (prevLod matches, physics only at LOD 0)');
  h.assert(stream.unregistered && stream.probeAfter[0] === 0 && stream.probeAfter[1] === 0, 'unregisterProvider unloads the provider content');
  // both visits to the origin arrive from the same far corner: identical unless the rings overlap
  const tol = stream.radii.lod2 <= 2500 ? 0 : 0.03;
  const same = (a, b) => Math.abs(a - b) <= tol * Math.max(a, b);
  h.assert(same(last.loaded, first.loaded) && same(last.geometries, first.geometries) && last.colliders === first.colliders && same(last.meshes, first.meshes),
    'returning to the start restores the same state: no leaks (' + JSON.stringify(first) + ' vs ' + JSON.stringify(last) + ')');
  h.assert(stream.lodEvents > 500 && stream.physEvents > 10, 'chunk:lod / chunk:physics events fired (' + stream.lodEvents + ' / ' + stream.physEvents + ')');
  h.assert(stream.outside === null, 'chunks.at outside the world → null');
  h.log('streaming: ' + stream.visits.map((v) => v.loaded + '/' + v.lod0 + '/' + v.physics).join('  ') + '  (loaded/lod0/physics), radii ' + JSON.stringify(stream.radii));

  // ---- sky / weather / water -----------------------------------------------------------------
  const env = await h.evalG((G) => {
    const res = {};
    const S = G.sky;
    S.setHour(12);
    G.debug.advance(1 / 60, { render: false });
    res.noon = { night: S.isNight, sunY: S.sunDir.y, intensity: S.sunLight.intensity, ambient: S.ambient, hour: G.time.hour, fog: G.scene.fog ? G.scene.fog.far : 0 };
    S.setHour(23.5);
    G.debug.advance(1 / 60, { render: false });
    res.late = { night: S.isNight, sunY: S.sunDir.y, intensity: S.sunLight.intensity, ambient: S.ambient, nightF: S.night, lightY: S.lightDir.y };
    res.sunIsLight = S.sunLight.isDirectionalLight === true;
    const Wt = G.weather;
    let ev = null;
    const off = G.events.on('weather:change', (e) => (ev = { weather: e.weather, prev: e.prev }));
    res.kinds = Wt.kinds.join(',');
    res.setOk = Wt.set('rain', { instant: true });
    res.rain = { current: Wt.current, rain: Wt.rainIntensity, wet: Wt.wetness, wind: Wt.windSpeed, dir: Math.hypot(Wt.windDir.x, Wt.windDir.z), overcast: Wt.overcast };
    res.event = ev;
    res.unknown = Wt.set('frogs');
    G.debug.setWeather('fog');
    G.debug.advance(0.1, { render: false });
    res.fog = { current: Wt.current, far: G.scene.fog.far };
    Wt.set('snow');
    G.debug.advance(30, { render: false });
    res.snow = { current: Wt.current, snow: Wt.snowIntensity, rain: Wt.rainIntensity };
    for (const k of Wt.kinds) Wt.set(k, { instant: true });
    off();
    Wt.set('clear', { instant: true });
    S.setHour(8);
    G.debug.advance(1 / 60, { render: false });
    const Wa = G.water;
    res.water = {
      h: Wa.heightAt(6000, 0, G.time.game), deep: Wa.isUnderwater({ x: 6000, y: -2, z: 0 }), above: Wa.isUnderwater({ x: 6000, y: 1, z: 0 }),
      land: Wa.isUnderwater({ x: 0, y: -2, z: 0 }), depth: Wa.depthAt(6000, 0),
    };
    return res;
  });
  h.assert(!env.noon.night && env.noon.sunY > 0.7 && env.noon.intensity > 2 && env.noon.ambient > 0.9 && Math.abs(env.noon.hour - 12) < 0.01, 'noon: sun up (' + JSON.stringify(env.noon) + ')');
  h.assert(env.late.night && env.late.sunY < -0.5 && env.late.intensity < 0.6 && env.late.ambient < 0.3 && env.late.nightF > 0.95 && env.late.lightY > 0.2, 'night: moon light (' + JSON.stringify(env.late) + ')');
  h.assert(env.sunIsLight && env.noon.fog > 500, 'sunLight is a DirectionalLight, fog is set');
  h.assert(env.kinds === 'clear,cloudy,rain,storm,fog,snow', 'weather kinds');
  h.assert(env.setOk && env.rain.current === 'rain' && env.rain.rain > 0.3 && env.rain.wet > 0.3 && env.rain.wind > 0 && Math.abs(env.rain.dir - 1) < 1e-6, 'weather.set(rain) (' + JSON.stringify(env.rain) + ')');
  h.assert(env.event && env.event.weather === 'rain' && env.event.prev === 'clear', 'weather:change event');
  h.assert(env.unknown === false, 'unknown weather is rejected');
  h.assert(env.fog.current === 'fog' && env.fog.far < env.noon.fog * 0.4, 'fog shortens the view (' + JSON.stringify(env.fog) + ')');
  h.assert(env.snow.current === 'snow' && env.snow.snow > 0.6 && env.snow.rain < 0.05, 'weather transitions over time (' + JSON.stringify(env.snow) + ')');
  h.assert(env.water.h === 0 && env.water.deep && !env.water.above && !env.water.land && env.water.depth > 10, 'water queries (' + JSON.stringify(env.water) + ')');

  // ---- screenshots ---------------------------------------------------------------------------
  const shots = [];
  const frame = async (name, setup, arg) => {
    await h.evalG(setup, arg);
    await h.settle();
    await h.evalG((G) => {
      for (let i = 0; i < 2; i++) G.frame(1 / 60, true);
    });
    const stats = await h.evalG((G) => ({ screen: G.debug.screenStats(), info: G.renderer.info() }));
    shots.push({ name, std: stats.screen.std, distinct: stats.screen.distinct, drawCalls: stats.info.drawCalls, tris: stats.info.tris });
    await h.shot(name);
  };
  await frame('world-city', (G) => {
    G.ui.hud.setVisible(false);
    if (G.touch) G.touch.setVisible(false);
    G.sky.setHour(9.5);
    G.debug.cam(-150, 5.2, 9.2, -40, 2.0, -1);
  });
  await frame('world-bird', (G) => {
    G.sky.setHour(15);
    G.debug.cam(-520, 420, 700, 60, 0, -40);
  });
  await frame('world-night', (G) => {
    G.sky.setHour(22);
    G.debug.cam(-150, 5.2, 9.2, -40, 2.0, -1);
  });
  await h.evalG((G) => {
    G.ui.hud.setVisible(true);
    if (G.touch) G.touch.setVisible(true);
    G.sky.setHour(8);
    G.debug.camRelease();
    const sp = G.world.spawnPoint;
    G.debug.teleport(sp.x, sp.z);
  });
  for (const s of shots) h.log(s.name + ': std ' + s.std + ', ' + s.distinct + ' colours, ' + s.drawCalls + ' draw calls, ' + s.tris + ' tris');
  h.assert(shots[0].std > 8 && shots[1].std > 8, 'day screenshots show a scene');
  h.assert(shots[2].std < shots[0].std + 40 && shots[2].distinct > 8, 'night screenshot rendered');
};
