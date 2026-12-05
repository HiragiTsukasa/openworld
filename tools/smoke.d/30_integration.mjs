// Integration walkthrough: the placeholder world + the gameplay slice working TOGETHER.
//
//   title → loading → new game → player on the ground at G.world.spawnPoint (chunks streamed,
//   colliders live) → walk 5 s → enter the starter car → drive along the nearest lane for 8 s →
//   teleport to three far places (settle) → swim (the car left behind waits outside the physics
//   ring) → day / night → stats are sane.
//
// Screenshots: shots/integration-foot.png, -drive.png, -far.png.

export const timeout = 900;

export default async (page, h) => {
  // ---- title → loading → game ------------------------------------------------------------------
  const flow = await h.evalG(async (G) => {
    const out = {};
    const p = G.player;
    G.vehicles.clear();
    G.debug.setTime(8);
    // start somewhere else, so the new game really has to move + stream
    G.debug.teleport(900, -1500);
    G.debug.settle();
    const loads = G.menus.loadCount;
    let newGames = 0;
    let closed = null;
    const offNew = G.events.on('game:new', () => newGames++);
    const offClosed = G.events.on('title:closed', (e) => (closed = e));
    G.menus.showTitle();
    G.debug.advance(0.5, { render: false });
    out.title = G.menus.titleShown && !p.controlEnabled && !G.hud.visible && G.input.context === 'menu' && G.cameraRig.mode === 'cinematic';
    const promise = G.menus.startNewGame({ confirm: false });
    out.loadingShown = G.menus.loading && !!document.querySelector('.mg-load-screen');
    out.controlWhileLoading = p.controlEnabled;
    out.result = await promise;
    offNew();
    offClosed();
    out.newGames = newGames;
    out.closed = closed;
    out.loadSteps = G.menus.loadCount - loads;
    out.after = !G.menus.loading && !G.menus.titleShown && !document.querySelector('.mg-load-screen:not(.out)');
    out.control = p.controlEnabled && G.hud.visible && G.input.context === 'foot' && G.cameraRig.mode === 'follow';
    const sp = G.world.spawnPoint;
    out.spawn = { x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw };
    out.offSpawn = Math.hypot(p.pos.x - sp.x, p.pos.z - sp.z);
    // "ready before control": nothing was simulated since the title closed
    out.readyAtHandover = G.chunks.isReady(p.pos.x, p.pos.z) && G.chunks.readyAround(p.pos.x, p.pos.z, G.chunks.radii.physics);
    out.pending = G.chunks.pendingCount;
    G.debug.advance(1, { render: false });
    const gy = G.world.groundAt(p.pos.x, p.pos.z);
    out.state = p.state;
    out.grounded = p.grounded;
    out.dy = p.pos.y - gy;
    out.moved = Math.hypot(p.pos.x - sp.x, p.pos.z - sp.z);
    // the collider under the feet really exists (not only the analytic safety net)
    const hit = G.physics.raycast({ x: p.pos.x, y: p.pos.y + 30, z: p.pos.z }, { x: 0, y: -1, z: 0 }, 100, { groups: G.physics.GROUPS.TERRAIN, excludeBody: p.body });
    out.colliderDy = hit ? hit.point.y - gy : null;
    out.money = G.economy.money === G.economy.startMoney;
    out.health = p.health === p.maxHealth;
    out.providers = G.chunks.providers.map((q) => q.name);
    out.district = (G.world.districtAt(p.pos.x, p.pos.z) || {}).name || null;
    out.surface = G.world.surfaceAt(p.pos.x, p.pos.z);
    // radar: G.minimap draws G.world.mapImage into the HUD canvas
    const img = G.world.mapImage;
    out.mapImage = !!img && img.width >= 1024 && img.height >= 1024;
    G.hud.refresh();
    const c = G.hud.minimapCanvas;
    out.radar = null;
    if (c && c.width > 0) {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const seen = new Set();
      let opaque = 0;
      for (let i = 0; i < d.length; i += 16) {
        if (d[i + 3] > 200) opaque++;
        seen.add((d[i] >> 4) | ((d[i + 1] >> 4) << 4) | ((d[i + 2] >> 4) << 8));
      }
      out.radar = { colours: seen.size, opaque: opaque / (d.length / 16), owns: !!(G.minimap && G.minimap.ownsRadar) };
    }
    return out;
  });
  h.assert(flow.title, 'title screen: menu context, cinematic camera, HUD hidden, no player control');
  h.assert(flow.loadingShown && !flow.controlWhileLoading, 'loading card is up (and the player frozen) while the new game streams');
  h.assert(flow.result === true && flow.newGames === 1 && flow.loadSteps === 1, 'startNewGame resolved after one loading step and one game:new');
  h.assert(flow.closed && flow.closed.newGame === true, 'title:closed {newGame: true} was emitted');
  h.assert(flow.after && flow.control, 'title + loading card are gone; HUD, foot controls and follow camera are back');
  h.assert(flow.offSpawn < 0.5, 'player is at G.world.spawnPoint after the new game (' + flow.offSpawn.toFixed(2) + ' m off)');
  h.assert(flow.readyAtHandover && flow.pending === 0, 'chunks + colliders around the spawn were ready when control was handed over (pending ' + flow.pending + ')');
  h.assert(flow.state === 'foot' && flow.grounded, 'player stands on the ground (' + flow.state + ', grounded ' + flow.grounded + ')');
  h.assert(Math.abs(flow.dy) < 0.08, 'player y ≈ world.groundAt (dy ' + flow.dy.toFixed(3) + ')');
  h.assert(flow.moved < 0.3, 'player did not slide away from the spawn point (' + flow.moved.toFixed(2) + ' m)');
  h.assert(flow.colliderDy !== null && Math.abs(flow.colliderDy) < 0.08, 'a terrain / sidewalk collider lies exactly at groundAt under the player (' + flow.colliderDy + ')');
  h.assert(flow.money && flow.health, 'new game resets money and health');
  for (const name of ['terrain', 'roadmesh', 'buildings', 'props', 'vegetation', 'landmarks', 'interiors']) {
    h.assert(flow.providers.includes(name), 'chunk provider "' + name + '" is registered with G.chunks');
  }
  h.assert(flow.mapImage, 'G.world.mapImage is a ≥ 1024² canvas');
  h.assert(flow.radar && flow.radar.owns && flow.radar.colours >= 4 && flow.radar.opaque > 0.4, 'HUD radar shows the world map (' + JSON.stringify(flow.radar) + ')');
  h.log('spawn ' + JSON.stringify(flow.spawn) + ' in ' + flow.district + ' on ' + flow.surface + ', providers: ' + flow.providers.join(' '));

  // ---- walk for 5 s ----------------------------------------------------------------------------
  const walk = await h.evalG((G) => {
    const p = G.player;
    const a = p.pos.clone();
    let minDy = Infinity;
    let maxDy = -Infinity;
    let airborne = 0;
    // walk along the street: the spawn faces across it into the lot opposite, which holds a real building now
    const nl = G.roads && G.roads.nearestLane ? G.roads.nearestLane(p.pos.x, p.pos.z, 200) : null;
    const lp = nl && nl.lane && G.roads.lanePoint ? G.roads.lanePoint(nl.lane, nl.s, {}) : null;
    if (lp && Number.isFinite(lp.dx)) {
      p.teleport(p.pos.x, NaN, p.pos.z, Math.atan2(lp.dx, lp.dz));
      if (G.cameraRig.snap) G.cameraRig.snap();
      G.debug.advance(0.1, { render: false });
      a.copy(p.pos);
    }
    G.input.simulate({ move: { x: 0, y: 1 } });
    for (let i = 0; i < 50; i++) {
      G.debug.advance(0.1, { render: false });
      const dy = p.pos.y - G.world.groundAt(p.pos.x, p.pos.z);
      if (dy < minDy) minDy = dy;
      if (dy > maxDy) maxDy = dy;
      if (!p.grounded) airborne++;
    }
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    const anim = p.character.state;
    G.input.simulate(null);
    G.debug.advance(0.5, { render: false });
    return { dist: Math.hypot(p.pos.x - a.x, p.pos.z - a.z), speed, anim, minDy, maxDy, airborne, grounded: p.grounded, state: p.state, dy: p.pos.y - G.world.groundAt(p.pos.x, p.pos.z) };
  });
  h.assert(walk.dist > 12, 'player walked > 12 m in 5 s across sidewalk / curb / road (' + walk.dist.toFixed(1) + ' m)');
  h.assert(walk.speed > 2 && (walk.anim === 'run' || walk.anim === 'walk'), 'run speed + animation while walking (' + walk.speed.toFixed(2) + ' m/s, ' + walk.anim + ')');
  h.assert(walk.minDy > -0.2 && walk.maxDy < 0.45, 'feet stay on the walkable surface (dy ' + walk.minDy.toFixed(2) + ' .. ' + walk.maxDy.toFixed(2) + ')');
  h.assert(walk.airborne <= 6, 'player is not bouncing while walking (' + walk.airborne + '/50 samples airborne)');
  h.assert(walk.state === 'foot' && walk.grounded && Math.abs(walk.dy) < 0.08, 'player is grounded at groundAt after the walk (dy ' + walk.dy.toFixed(3) + ')');
  await h.shot('integration-foot');

  // ---- starter car → drive along the nearest lane for 8 s --------------------------------------
  const drive = await h.evalG((G) => {
    const out = {};
    const p = G.player;
    const roads = G.roads;
    const sp = G.world.spawnPoint;
    const car = G.traffic.starter;
    out.starter = !!car && car.alive !== false;
    if (!out.starter) return out;
    G.debug.advance(1, { render: false });
    out.starterDist = Math.hypot(car.pos.x - sp.x, car.pos.z - sp.z);
    out.restDy = car.pos.y - G.world.groundAt(car.pos.x, car.pos.z);
    out.restUp = !car.upsideDown;
    out.onRoad = roads.isOnRoad(car.pos.x, car.pos.z);
    // walk up to the car and use the real interaction path
    p.teleport(car.pos.x - Math.cos(car.yaw) * 2.2, NaN, car.pos.z + Math.sin(car.yaw) * 2.2, car.yaw);
    G.debug.advance(0.3, { render: false });
    out.offer = (car.getInteractions(p)[0] || {}).label;
    out.entered = p.enterVehicle(car);
    out.state = p.state;
    out.ctx = G.input.context;
    out.cam = G.cameraRig.mode;
    if (!out.entered) return out;

    // pure pursuit along the lane chain (prefers going straight at intersections)
    const lp = {};
    const near = {};
    const aim = (look) => {
      const r = roads.nearestLane(car.pos.x, car.pos.z, 40, near);
      if (!r) return null;
      let lane = r.lane;
      let s = r.s + look;
      for (let guard = 0; guard < 6 && s > lane.length; guard++) {
        if (!lane.next || lane.next.length === 0) {
          s = lane.length;
          break;
        }
        let k = lane.turns ? lane.turns.indexOf('straight') : 0;
        if (k < 0) k = 0;
        s -= lane.length;
        const next = lane.next[k];
        lane = typeof next === 'object' ? next : roads.lanes[next];
      }
      return roads.lanePoint(lane, Math.min(s, lane.length - 0.01), lp);
    };
    const a = car.pos.clone();
    let maxSpeed = 0;
    let minDy = Infinity;
    let maxDy = -Infinity;
    let minUp = 1;
    let offRoad = 0;
    let maxLane = 0;
    const bearing = (t) => {
      if (!t) return 0;
      const d = Math.atan2(t.x - car.pos.x, t.z - car.pos.z) - car.yaw;
      return Math.atan2(Math.sin(d), Math.cos(d));
    };
    for (let i = 0; i < 80; i++) {
      const v = Math.abs(car.speed);
      const d = bearing(aim(8 + v * 0.8));
      const dFar = bearing(aim(18 + v * 1.8));
      const steer = Math.max(-1, Math.min(1, -d * 2.2)); // +steer = right = decreasing yaw
      // slow down for bends / turns like a sane driver
      const bend = Math.max(Math.abs(d), Math.abs(dFar));
      const want = bend < 0.12 ? 17 : bend < 0.45 ? 11 : 7;
      G.input.simulate({ throttle: v < want ? 1 : 0, brake: v > want + 2 ? 0.7 : 0, steer });
      G.debug.advance(0.1, { render: false });
      const dy = car.pos.y - G.world.groundAt(car.pos.x, car.pos.z);
      if (dy < minDy) minDy = dy;
      if (dy > maxDy) maxDy = dy;
      if (car.speed > maxSpeed) maxSpeed = car.speed;
      if (!roads.isOnRoad(car.pos.x, car.pos.z)) offRoad++;
      const q = car.body.rotation();
      // world up component of the body's local +Y
      const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
      if (uy < minUp) minUp = uy;
      // lane polylines end at the stop lines: measure the offset between intersections only
      const info = roads.roadInfoAt(car.pos.x, car.pos.z);
      if (info && !info.node) {
        const r = roads.nearestLane(car.pos.x, car.pos.z, 60, near);
        if (r && r.dist > maxLane) maxLane = r.dist;
      }
    }
    out.maxSpeed = maxSpeed;
    out.speed = car.speed;
    out.dist = Math.hypot(car.pos.x - a.x, car.pos.z - a.z);
    out.minDy = minDy;
    out.maxDy = maxDy;
    out.minUp = minUp;
    out.offRoad = offRoad;
    out.maxLane = maxLane;
    out.flipped = car.upsideDown;
    out.contacts = car.controller && car.controller.contacts;
    out.carries = p.pos.distanceTo(car.pos) < 0.6;
    out.chunkReady = G.chunks.isReady(car.pos.x, car.pos.z);
    out.health = car.health / (car.maxHealth || car.health || 1);
    G.__integrationCar = car;
    return out;
  });
  h.assert(drive.starter, 'the new game parked a starter car (G.traffic.starter)');
  h.assert(drive.starterDist < 30, 'starter car is near the spawn point (' + drive.starterDist.toFixed(1) + ' m)');
  h.assert(Math.abs(drive.restDy) < 0.35 && drive.restUp, 'starter car rests upright on the road surface (dy ' + drive.restDy.toFixed(2) + ')');
  h.assert(drive.offer === '乗る', 'the car offers 乗る to the player standing next to it (' + drive.offer + ')');
  h.assert(drive.entered && drive.state === 'vehicle' && drive.ctx === 'car' && drive.cam === 'vehicle', 'player entered the car (state ' + drive.state + ', ctx ' + drive.ctx + ', cam ' + drive.cam + ')');
  await h.shot('integration-drive');
  h.log('drive: ' + JSON.stringify(drive));
  h.assert(drive.maxSpeed > 8, 'car exceeds 8 m/s on the road within 8 s (' + drive.maxSpeed.toFixed(1) + ' m/s)');
  h.assert(drive.dist > 45, 'car travelled > 45 m along the lane (' + drive.dist.toFixed(1) + ' m)');
  h.assert(drive.minDy > -0.25 && drive.maxDy < 0.9, 'car stays on the road surface, never below ground (dy ' + drive.minDy.toFixed(2) + ' .. ' + drive.maxDy.toFixed(2) + ')');
  h.assert(!drive.flipped && drive.minUp > 0.8, 'car never flipped or rolled (min up ' + drive.minUp.toFixed(2) + ')');
  h.assert(drive.offRoad <= 4 && drive.maxLane < 2.5, 'car follows the lane (' + drive.offRoad + '/80 samples off the roadway, max lane offset ' + drive.maxLane.toFixed(1) + ' m)');
  h.assert(drive.carries && drive.chunkReady, 'player rides along and the world streams under the car');
  h.assert(drive.health > 0.9, 'no crash damage while following the lane (health ' + drive.health.toFixed(2) + ')');

  const stop = await h.evalG((G) => {
    const p = G.player;
    const car = G.__integrationCar;
    G.input.simulate({ brake: 1, handbrake: 1 });
    for (let i = 0; i < 60 && Math.abs(car.speed) > 0.5; i++) G.debug.advance(0.1, { render: false });
    G.input.simulate(null);
    G.debug.advance(0.3, { render: false });
    const speed = Math.abs(car.speed);
    const exited = p.exitVehicle();
    G.debug.advance(0.6, { render: false });
    const out = { speed, exited, state: p.state, ctx: G.input.context, grounded: p.grounded, dy: p.pos.y - G.world.groundAt(p.pos.x, p.pos.z), gap: Math.hypot(p.pos.x - car.pos.x, p.pos.z - car.pos.z) };
    G.debug.advance(1.5, { render: false });
    G.__integrationCarY = car.pos.y;
    return out;
  });
  h.assert(stop.speed < 1.5, 'car brakes to a stop (' + stop.speed.toFixed(2) + ' m/s)');
  h.assert(stop.exited && stop.state === 'foot' && stop.ctx === 'foot' && stop.grounded && Math.abs(stop.dy) < 0.1, 'player gets out and stands on the road (dy ' + stop.dy.toFixed(3) + ', gap ' + stop.gap.toFixed(1) + ' m)');

  // ---- three far places -------------------------------------------------------------------------
  const places = await h.evalG((G) => {
    const w = G.world;
    const sp = w.spawnPoint;
    const list = [];
    // 1. the far side of the city: the safehouse farthest from the spawn
    let far = null;
    for (const poi of w.pois) {
      if (poi.type !== 'safehouse') continue;
      const d = Math.hypot(poi.x - sp.x, poi.z - sp.z);
      if (!far || d > far.d) far = { d, x: poi.x, z: poi.z, name: 'safehouse' };
    }
    if (far) list.push(far);
    // 2. the hills: the highest land point on a coarse grid
    let top = null;
    for (let x = -3000; x <= 3000; x += 125) {
      for (let z = -3000; z <= 3000; z += 125) {
        if (w.isWater(x, z)) continue;
        const y = w.heightAt(x, z);
        if (!top || y > top.y) top = { x, z, y, name: 'hill' };
      }
    }
    if (top) list.push(top);
    // 3. the beach: walk outwards from the origin until the sand starts
    for (let r = 1500; r < 5000; r += 10) {
      const x = -r * 0.6;
      const z = r * 0.8;
      if (w.surfaceAt(x, z) === 'sand' || w.biomeAt(x, z) === 'beach') {
        list.push({ x, z, name: 'beach' });
        break;
      }
    }
    return list.map((q) => ({ x: q.x, z: q.z, name: q.name, d: Math.hypot(q.x - sp.x, q.z - sp.z) }));
  });
  h.assert(places.length === 3, 'found three far places (' + places.map((q) => q.name).join(', ') + ')');
  for (const place of places) {
    h.assert(place.d > 400, place.name + ' is far from the spawn (' + place.d.toFixed(0) + ' m)');
    await h.evalG((G, q) => G.debug.teleport(q.x, q.z), place);
    const pending = await h.settle();
    const at = await h.evalG((G, q) => {
      const p = G.player;
      G.debug.advance(1.5, { render: false });
      const gy = G.world.groundAt(p.pos.x, p.pos.z);
      const hit = G.physics.raycast({ x: p.pos.x, y: p.pos.y + 40, z: p.pos.z }, { x: 0, y: -1, z: 0 }, 200, { groups: G.physics.GROUPS.TERRAIN, excludeBody: p.body });
      // query hits are pooled: read the value now, before more simulation reuses the object
      const colliderDy = hit ? hit.point.y - gy : null;
      // a car dropped next to the player must come to rest on this ground too
      // (the drop point is found by query: next to a safehouse +5 / +3 may be inside its building)
      const cs = (G.debug.findClearSpot && G.debug.findClearSpot(p.pos.x + 5, p.pos.z + 3, { radius: 2.8, maxR: 50 })) || { x: p.pos.x + 5, z: p.pos.z + 3 };
      const car = G.vehicles.spawn('offroad', { pos: { x: cs.x, z: cs.z }, yaw: 0.6 });
      G.debug.advance(2.5, { render: false });
      const carDy = car.pos.y - G.world.groundAt(car.pos.x, car.pos.z);
      const carOk = !car.upsideDown && Math.hypot(car.pos.x - cs.x, car.pos.z - cs.z) < 25;
      G.vehicles.despawn(car);
      const st = G.debug.stats();
      return {
        off: Math.hypot(p.pos.x - q.x, p.pos.z - q.z),
        dy: p.pos.y - gy,
        y: p.pos.y,
        grounded: p.grounded,
        state: p.state,
        ready: G.chunks.isReady(p.pos.x, p.pos.z),
        pendingChunks: G.chunks.pendingCount,
        colliderDy,
        carDy,
        carOk,
        surface: G.world.surfaceAt(p.pos.x, p.pos.z),
        biome: G.world.biomeAt(p.pos.x, p.pos.z),
        chunks: st.chunks,
        physicsChunks: G.chunks.physicsCount,
        colliders: st.colliders,
      };
    }, place);
    h.log(place.name + ' (' + place.x.toFixed(0) + ', ' + place.z.toFixed(0) + '): ' + JSON.stringify(at));
    h.assert(pending === 0 && at.pendingChunks === 0 && at.ready, place.name + ': world settled after the teleport');
    h.assert(at.off < 3 && at.state === 'foot' && at.grounded && Math.abs(at.dy) < 0.1, place.name + ': player stands on the ground (dy ' + at.dy.toFixed(3) + ', ' + at.state + ')');
    h.assert(at.colliderDy !== null && Math.abs(at.colliderDy) < 0.1, place.name + ': collider matches groundAt (' + at.colliderDy + ')');
    h.assert(at.carOk && at.carDy > -0.3 && at.carDy < 1.2, place.name + ': a car rests on the terrain (dy ' + at.carDy.toFixed(2) + ')');
    h.assert(at.physicsChunks >= 1 && at.physicsChunks <= 16, place.name + ': physics ring is small (' + at.physicsChunks + ' chunks)');
    if (place.name === 'hill') await h.shot('integration-far');
  }

  // ---- water: the sea is there and the player swims in it --------------------------------------
  const sea = await h.evalG((G) => {
    const w = G.world;
    const p = G.player;
    const out = { mesh: !!(G.water && G.water.mesh && G.water.mesh.visible !== false), level: G.water ? G.water.level : null };
    // first deep-water point going west from the island
    let x = NaN;
    for (let r = 2000; r < 6000; r += 20) {
      if (w.isWater(-r, 0) && w.waterLevelAt(-r, 0) - w.heightAt(-r, 0) > 4) {
        x = -r;
        break;
      }
    }
    out.x = x;
    if (!Number.isFinite(x)) return out;
    G.debug.teleport(x, 0, w.waterLevelAt(x, 0) + 1);
    G.debug.settle();
    G.debug.advance(3, { render: false });
    out.state = p.state;
    out.depthBelowSurface = w.waterLevelAt(p.pos.x, p.pos.z) - p.pos.y;
    out.floor = w.heightAt(p.pos.x, p.pos.z);
    out.alive = p.alive;
    // the car that was left in the city: its chunk has no colliders now — it must wait, not fall
    const car = G.__integrationCar;
    out.car = { alive: car.alive !== false && G.vehicles.list.includes(car), suspended: car.suspended, drop: G.__integrationCarY - car.pos.y, chunkPhysics: !!(G.chunks.at(car.pos.x, car.pos.z) || {}).physics };
    return out;
  });
  h.log('sea: ' + JSON.stringify(sea));
  h.assert(sea.mesh && sea.level === 0, 'water plane exists at sea level');
  h.assert(Number.isFinite(sea.x), 'found deep water off the west coast');
  h.assert(sea.state === 'swim' && sea.alive, 'player swims in deep water (' + sea.state + ')');
  h.assert(sea.depthBelowSurface > 0.3 && sea.depthBelowSurface < 2.2, 'swimmer floats at the surface (' + sea.depthBelowSurface.toFixed(2) + ' m below)');
  h.assert(sea.car.alive && !sea.car.chunkPhysics && sea.car.suspended && Math.abs(sea.car.drop) < 0.05, 'the car left outside the physics ring is held in place (' + JSON.stringify(sea.car) + ')');

  // ---- day / night comes from the sky ----------------------------------------------------------
  const sky = await h.evalG((G) => {
    const sp = G.world.spawnPoint;
    G.player.teleport(sp.x, sp.y, sp.z, sp.yaw);
    G.debug.settle();
    const out = {};
    G.debug.setTime(12);
    G.debug.advance(0.2);
    out.noon = { night: G.sky.night, isNight: G.sky.isNight, sun: G.sky.sunDir.y, light: G.sky.sunLight.intensity, lum: G.debug.screenStats().mean };
    G.debug.setTime(23.5);
    G.debug.advance(0.2);
    out.midnight = { night: G.sky.night, isNight: G.sky.isNight, sun: G.sky.sunDir.y, light: G.sky.sunLight.intensity, lum: G.debug.screenStats().mean };
    G.debug.setTime(8);
    G.debug.advance(0.2, { render: false });
    out.clock = G.time.hour;
    // back in the city: the parked car is simulated again and still stands on the road
    const car = G.__integrationCar;
    G.debug.teleport(car.pos.x + 4, car.pos.z + 4);
    G.debug.settle();
    G.debug.advance(2, { render: false });
    out.car = { alive: car.alive !== false && G.vehicles.list.includes(car), suspended: car.suspended, dy: car.pos.y - G.world.groundAt(car.pos.x, car.pos.z), flipped: car.upsideDown };
    delete G.__integrationCar;
    delete G.__integrationCarY;
    return out;
  });
  h.log('sky: ' + JSON.stringify(sky));
  h.assert(!sky.noon.isNight && sky.noon.sun > 0.5, 'noon: sun is high');
  h.assert(sky.midnight.isNight && sky.midnight.night > 0.8 && sky.midnight.sun < 0, 'midnight: night, sun below the horizon');
  h.assert(sky.car.alive && !sky.car.suspended && !sky.car.flipped && Math.abs(sky.car.dy) < 0.35, 'the car is back in the simulation, on its wheels, when the player returns (' + JSON.stringify(sky.car) + ')');
  h.assert(sky.midnight.lum < sky.noon.lum * 0.6, 'the rendered frame is much darker at night (' + sky.midnight.lum.toFixed(0) + ' vs ' + sky.noon.lum.toFixed(0) + ')');

  // ---- stats ------------------------------------------------------------------------------------
  const end = await h.evalG((G) => {
    G.vehicles.clear();
    G.npcs.clear();
    G.debug.advance(0.5);
    const st = G.debug.stats();
    // static building colliders (G.buildings, physics radius) are counted on their own (60_buildings checks them)
    const bldColliders = G.buildings && G.buildings.stats ? G.buildings.stats().colliders : 0;
    return { st, bldColliders, vehicles: G.vehicles.list.length, starter: G.traffic.starter, wanted: G.police.level, state: G.player.state, health: G.player.health };
  });
  const st = end.st;
  h.log('stats: ' + JSON.stringify(st));
  h.assert(st.errors === 0, 'no errors recorded');
  h.assert(st.jobs === 0, 'no generation jobs left');
  h.assert(st.chunks > 50 && st.chunks < 4096, 'chunk count is sane (' + st.chunks + ')');
  h.assert(st.drawCalls > 20 && st.drawCalls < 700, 'draw calls are sane (' + st.drawCalls + ')');
  h.assert(st.tris > 5000 && st.tris < 1500000, 'triangle count is sane (' + st.tris + ')');
  h.assert(st.bodies >= 1 && st.bodies < 40 && st.colliders - end.bldColliders < 200, 'no leaked physics bodies / colliders (' + st.bodies + ' bodies, ' + st.colliders + ' colliders, ' + end.bldColliders + ' of them buildings)');
  h.assert(st.entities >= 1 && st.entities < 40 && st.vehicles === 0 && end.vehicles === 0 && !end.starter, 'no leaked entities (' + st.entities + ' entities, ' + st.vehicles + ' vehicles)');
  h.assert(end.state === 'foot' && end.health > 0 && end.wanted === 0, 'player ends alive, on foot and not wanted');
};
