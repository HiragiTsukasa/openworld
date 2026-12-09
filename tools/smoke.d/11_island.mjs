// MUGEN CITY smoke — 無限島 (world stage 1): island layout, queries, height / collider
// consistency across biomes, district table, water bodies, streaming stress (teleports + a
// 150 m/s straight-line flight with bounded memory).

export default async (page, h) => {
  // ---- layout, queries, district table -------------------------------------------------------
  const lay = await h.evalG((G) => {
    const W = G.world;
    const res = {};
    let s = 77177;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    // queries never NaN / throw, anywhere (incl. outside the world and NaN input)
    let bad = 0;
    const nrm = { x: 0, y: 0, z: 0 };
    const pts = [[NaN, 0], [0, NaN], [1e9, -1e9], [-8192, -8192], [8191.9, 8191.9], [Infinity, 3]];
    for (let i = 0; i < 1500; i++) pts.push([(rnd() * 2 - 1) * 8400, (rnd() * 2 - 1) * 8400]);
    for (const [x, z] of pts) {
      const vals = [W.heightAt(x, z), W.baseHeightAt(x, z), W.groundAt(x, z), W.waterLevelAt(x, z)];
      W.normalAt(x, z, nrm);
      vals.push(nrm.x, nrm.y, nrm.z);
      for (const v of vals) if (Number.isNaN(v)) bad++;
      if (typeof W.biomeAt(x, z) !== 'string' || typeof W.surfaceAt(x, z) !== 'string' || typeof W.isWater(x, z) !== 'boolean') bad++;
      const d = W.districtAt(x, z);
      if (d !== null && (typeof d.id !== 'string' || typeof d.name !== 'string')) bad++;
    }
    res.badQueries = bad;
    // biome / surface variety over the island
    const biomes = {};
    const surfaces = {};
    for (let z = -6800; z <= 7000; z += 64) {
      for (let x = -6300; x <= 7600; x += 64) {
        biomes[W.biomeAt(x, z)] = 1;
        surfaces[W.surfaceAt(x, z)] = 1;
      }
    }
    res.biomes = Object.keys(biomes).sort();
    res.surfaces = Object.keys(surfaces).sort();
    // district table
    const need = ['central', 'neon', 'hills', 'oldtown', 'industrial', 'port', 'beach', 'university', 'stadium', 'airport',
      'fishing_town', 'onsen_town', 'desert_town', 'farm_village'];
    res.missingDistricts = need.filter((id) => !W.district(id));
    res.residential = W.districts.filter((d) => d.type === 'residential').length;
    res.badDistricts = W.districts.filter((d) => !(typeof d.id === 'string' && d.name && d.type && d.style && d.wealth >= 0 && d.wealth <= 1 &&
      d.density >= 0 && d.density <= 1 && Number.isFinite(d.baseY) && d.flatness >= 0 && d.flatness <= 1 && d.area > 0)).map((d) => d.id);
    res.cityArea = W.districts.filter((d) => d.kind === 'city').reduce((a, d) => a + d.area, 0);
    // every district style gets lots (buildings shows each typology somewhere)
    const styles = {};
    for (const l of W.lots) {
      const d = W.district(l.district);
      if (d) styles[d.style] = (styles[d.style] || 0) + 1;
    }
    res.lotStyles = styles;
    // flat buildable ground: downtown 2 × 2 km mostly gentle; the runway (1.6 km) level
    let gentle = 0;
    let n = 0;
    for (let z = -900; z <= 900; z += 60) {
      for (let x = -900; x <= 900; x += 60) {
        if (W.isWater(x, z)) continue;
        n++;
        W.normalAt(x, z, nrm);
        if (nrm.y > 0.985) gentle++;
      }
    }
    res.downtownGentle = gentle / Math.max(1, n);
    const rw = W.sites.runway;
    let rmin = Infinity;
    let rmax = -Infinity;
    for (let t = -800; t <= 800; t += 20) {
      const x = rw.x + Math.sin(rw.yaw) * t;
      const z = rw.z + Math.cos(rw.yaw) * t;
      const y = W.baseHeightAt(x, z);
      rmin = Math.min(rmin, y);
      rmax = Math.max(rmax, y);
    }
    res.runway = [rmin, rmax];
    // relief: peak, snow, volcano crater, land area
    res.stats = { land: W.stats.land, maxH: W.stats.maxH };
    res.peak = W.baseHeightAt(W.sites.peak.x, W.sites.peak.z);
    res.peakSurface = W.surfaceAt(W.sites.peak.x + 60, W.sites.peak.z + 60);
    const cr = W.sites.crater;
    res.crater = [W.baseHeightAt(cr.x, cr.z), W.baseHeightAt(cr.x + 240, cr.z)];
    // water bodies: lake (+ dam), rivers, ponds; inland water queries
    const wb = W.waterBodies || [];
    res.water = { lakes: wb.filter((b) => b.type === 'lake').length, rivers: wb.filter((b) => b.type === 'river').length, ponds: wb.filter((b) => b.type === 'pond').length };
    const lake = wb.find((b) => b.type === 'lake');
    if (lake) {
      res.lake = { level: lake.level, isWater: W.isWater(lake.x, lake.z), wl: W.waterLevelAt(lake.x, lake.z), bed: W.heightAt(lake.x, lake.z) };
    }
    const river = wb.find((b) => b.type === 'river');
    if (river && river.points && river.points.length > 2) {
      const p = river.points[Math.floor(river.points.length / 2)];
      res.river = { isWater: W.isWater(p.x, p.z), bedBelow: W.heightAt(p.x, p.z) < W.waterLevelAt(p.x, p.z) };
    }
    // map image + redraw hook
    res.map = W.mapImage && W.mapImage.width >= 2048;
    let drawn = 0;
    W.addMapLayer('smoke', () => drawn++, 95);
    W.redrawMap();
    W.mapImage;
    W.removeMapLayer('smoke');
    res.mapLayer = drawn >= 1;
    // flattener hook: heightAt follows it, baseHeightAt does not; removing it restores
    const x0 = -1500;
    const z0 = -4800;
    const before = W.heightAt(x0, z0);
    const base = W.baseHeightAt(x0, z0);
    const prev = W.getFlattener ? W.getFlattener() : null;
    W.setFlattener((x, z, hh) => (Math.abs(x - x0) < 40 && Math.abs(z - z0) < 40 ? 123 : prev ? prev(x, z, hh) : hh));
    res.flat = [W.heightAt(x0, z0), W.baseHeightAt(x0, z0), base];
    W.setFlattener(prev);
    res.flatRestored = Math.abs(W.heightAt(x0, z0) - before) < 1e-6;
    return res;
  });
  h.assert(lay.badQueries === 0, 'world queries never return NaN / throw (' + lay.badQueries + ' bad)');
  const wantBiomes = ['airport', 'beach', 'desert', 'farmland', 'forest', 'industrial', 'mountain', 'ocean', 'snow', 'suburb', 'urban', 'wetland'];
  h.assert(wantBiomes.every((b) => lay.biomes.includes(b)), 'all biomes occur (' + lay.biomes.join(',') + ')');
  h.assert(['grass', 'dirt', 'sand', 'rock', 'snow', 'water', 'mud'].every((k) => lay.surfaces.includes(k)), 'surface variety (' + lay.surfaces.join(',') + ')');
  h.assert(lay.missingDistricts.length === 0 && lay.residential >= 3, 'district table complete (missing ' + lay.missingDistricts + ', residential ' + lay.residential + ')');
  h.assert(lay.badDistricts.length === 0, 'districts carry id/name/type/style/wealth/density/baseY/flatness/area (' + lay.badDistricts + ')');
  h.assert(lay.cityArea >= 9e6, 'ムゲンシティ covers ≥ 9 km² (' + (lay.cityArea / 1e6).toFixed(1) + ')');
  const styles = ['downtown', 'neon', 'residential', 'hills', 'oldtown', 'industrial', 'port', 'beach', 'campus', 'fishing', 'onsen', 'desert', 'village'];
  h.assert(styles.every((k) => lay.lotStyles[k] > 0), 'lots exist for every district style (' + JSON.stringify(lay.lotStyles) + ')');
  h.assert(lay.downtownGentle > 0.85, 'downtown is buildable flat ground (' + (lay.downtownGentle * 100).toFixed(0) + '% gentle)');
  h.assert(lay.runway[1] - lay.runway[0] < 1.5 && lay.runway[0] > 2, 'the airport plateau holds a level 1.6 km runway (' + lay.runway.map((v) => v.toFixed(2)) + ')');
  h.assert(lay.stats.land >= 90e6, 'land ≥ 90 km² (' + (lay.stats.land / 1e6).toFixed(1) + ')');
  h.assert(lay.peak >= 650 && lay.peakSurface === 'snow', '無限岳 ≥ 650 m with a snow cap (' + lay.peak.toFixed(0) + ' m, ' + lay.peakSurface + ')');
  h.assert(lay.crater[1] - lay.crater[0] > 40, '焔島 has a crater (' + lay.crater.map((v) => v.toFixed(0)) + ')');
  h.assert(lay.water.lakes >= 1 && lay.water.rivers >= 2 && lay.water.ponds >= 3, 'water bodies ' + JSON.stringify(lay.water));
  h.assert(lay.lake && lay.lake.isWater && lay.lake.wl === lay.lake.level && lay.lake.bed < lay.lake.level - 3, 'lake: isWater / waterLevelAt / carved bed (' + JSON.stringify(lay.lake) + ')');
  h.assert(lay.river && lay.river.isWater && lay.river.bedBelow, 'river bed carved below its water level (' + JSON.stringify(lay.river) + ')');
  h.assert(lay.map && lay.mapLayer, 'mapImage 2048² + redrawMap / addMapLayer hook');
  h.assert(lay.flat[0] === 123 && Math.abs(lay.flat[1] - lay.flat[2]) < 1e-6 && lay.flatRestored, 'setFlattener drives heightAt, baseHeightAt stays natural (' + lay.flat + ')');
  h.log('island: land ' + (lay.stats.land / 1e6).toFixed(1) + ' km², peak ' + lay.peak.toFixed(0) + ' m, city ' + (lay.cityArea / 1e6).toFixed(1) + ' km², lots by style ' + JSON.stringify(lay.lotStyles));

  // ---- colliders vs heightAt at 100 land points across biomes --------------------------------
  const col = await h.evalG((G) => {
    const W = G.world;
    const P = G.physics;
    const down = { x: 0, y: -1, z: 0 };
    let s = 99991;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const places = [[-700, -2900], [-2300, -1500], [-4400, -250], [-4500, -1450], [3200, -3100], [3100, -5000],
      [-1600, -4800], [1500, 5900], [-1480, -5780], [1500, -2640]];
    const out = { n: 0, misses: 0, worst: 0, biomes: {}, steep: 0 };
    for (const [cx, cz] of places) {
      G.debug.teleport(cx, cz);
      let k = 0;
      for (let tries = 0; k < 10 && tries < 400; tries++) {
        const x = cx + (rnd() * 2 - 1) * 110;
        const z = cz + (rnd() * 2 - 1) * 110;
        if (W.isWater(x, z) || (G.roads.corridorAt && G.roads.corridorAt(x, z).kind !== 0)) continue;
        const want = W.heightAt(x, z);
        k++;
        out.n++;
        out.biomes[W.biomeAt(x, z)] = 1;
        const n = W.normalAt(x, z);
        if (n.y < 0.8) out.steep++;
        const hit = P.raycast({ x, y: want + 60, z }, down, 300, { groups: P.GROUPS.TERRAIN });
        if (!hit) out.misses++;
        else out.worst = Math.max(out.worst, Math.abs(hit.point.y - want));
      }
    }
    out.biomes = Object.keys(out.biomes);
    return out;
  });
  h.assert(col.n === 100 && col.misses === 0, '100 land points hit the terrain colliders (' + JSON.stringify(col) + ')');
  h.assert(col.worst < 0.03, 'collider surface equals heightAt within 3 cm (worst ' + col.worst.toFixed(4) + ' m)');
  h.assert(col.biomes.length >= 6 && col.steep >= 3, 'the probe covers ≥ 6 biomes and steep ground (' + col.biomes.join(',') + ', steep ' + col.steep + ')');

  // ---- airport: approach clear zones (nothing above 1:20 within ±60 m of the centreline for
  // 1.5 km past each threshold, lots.js RUNWAY_CLEAR), glide-path raycasts, helipad lots -------------
  const ap = await h.evalG((G) => {
    const W = G.world;
    const P = G.physics;
    const rw = W.sites.runway;
    const ax = Math.sin(rw.yaw);
    const az = Math.cos(rw.yaw);
    const out = { checked: 0, over: [], rays: 0, hits: [], ground: [], helipads: [] };
    const ends = [-1, 1].map((sg) => {
      const tx = rw.x + ax * (rw.length / 2) * sg;
      const tz = rw.z + az * (rw.length / 2) * sg;
      return { sg, tx, tz, ty: W.heightAt(tx, tz) };
    });
    // data: every planned building near the approaches stays under the surface (4 corners / part)
    for (const l of W.lots) {
      for (const e of ends) {
        const du = (l.cx - e.tx) * ax * e.sg + (l.cz - e.tz) * az * e.sg;
        const dv = Math.abs((l.cx - e.tx) * az - (l.cz - e.tz) * ax);
        if (du < -40 || du > 1540 || dv > 60 + Math.hypot(l.w, l.d) / 2) continue;
        const plan = G.buildings.plan(l);
        if (!plan) continue;
        const c = Math.cos(l.yaw);
        const s = Math.sin(l.yaw);
        for (const b of plan.buildings) {
          out.checked++;
          for (const p of b.parts) {
            for (const [lx, lz] of [[p.x0, p.z0], [p.x1, p.z0], [p.x0, p.z1], [p.x1, p.z1]]) {
              const x = l.cx + lx * c + lz * s;
              const z = l.cz - lx * s + lz * c;
              const u = (x - e.tx) * ax * e.sg + (z - e.tz) * az * e.sg;
              const v = Math.abs((x - e.tx) * az - (z - e.tz) * ax);
              if (u < 0 || u > 1500 || v > 60) continue;
              const top = l.y + b.height;
              const lim = e.ty + u / 20;
              if (top > lim && out.over.length < 6) out.over.push(l.id + '/' + b.type + ' ' + top.toFixed(1) + '>' + lim.toFixed(1));
            }
          }
        }
      }
    }
    // runtime: glide-path raycasts (1:20 from 1.5 m over each threshold) through the loaded colliders
    const groups = P.GROUPS ? P.GROUPS.STATIC | P.GROUPS.PROP : undefined;
    for (const e of ends) {
      for (const at of [250, 700]) {
        G.debug.teleport(e.tx + ax * e.sg * at, e.tz + az * e.sg * at);
        G.debug.settle(30000);
        const k = Math.hypot(1, 1 / 20);
        for (const off of [-40, 0, 40]) {
          const o = { x: e.tx + az * off, y: e.ty + 1.5, z: e.tz - ax * off };
          const dir = { x: (ax * e.sg) / k, y: 1 / 20 / k, z: (az * e.sg) / k };
          const hit = P.raycast(o, dir, 1500 * k, { groups });
          out.rays++;
          if (hit && out.hits.length < 6) out.hits.push(at + '/' + off + ' ' + (hit.entity ? hit.entity.type : '-') + ' @' + hit.distance.toFixed(0) + 'm y' + hit.point.y.toFixed(1));
          // the ground itself below the surface (samples every 20 m)
          for (let u = 20; u <= 1500; u += 20) {
            const x = o.x + ax * e.sg * u;
            const z = o.z + az * e.sg * u;
            const gy = W.heightAt(x, z);
            if (gy > e.ty + 1.5 + u / 20 && out.ground.length < 6) out.ground.push(Math.round(x) + ',' + Math.round(z) + ' ' + gy.toFixed(1));
          }
        }
      }
    }
    // helipads: their own special lot (not a car park with bays)
    for (const p of W.poisOfType('helipad')) {
      const l = p.lot || W.lotAt(p.x, p.z);
      out.helipads.push(p.name + ':' + (l ? l.zone : 'site'));
    }
    G.debug.teleport(0, 0);
    G.debug.settle(30000);
    return out;
  });
  h.log('airport approach', JSON.stringify(ap));
  h.assert(ap.checked > 0 && ap.over.length === 0, 'no building near the approaches rises above the 1:20 surface (' + ap.checked + ' checked; ' + ap.over.join('; ') + ')');
  h.assert(ap.rays === 12 && ap.hits.length === 0, 'glide-path raycasts west and east are clear of structures (' + ap.hits.join('; ') + ')');
  h.assert(ap.ground.length === 0, 'the ground stays under the approach surfaces (' + ap.ground.join('; ') + ')');
  h.assert(ap.helipads.length >= 1 && ap.helipads.every((s) => !s.endsWith(':parking')), 'helipads are not car parks (' + ap.helipads.join(', ') + ')');

  // ---- streaming stress: 12 teleports + a 150 m/s straight flight --------------------------------
  const st = await h.evalG((G) => {
    const C = G.chunks;
    const res = { tele: [], flight: [] };
    // loaded chunks inside their rings (chunks in the 24 m hysteresis band depend on the route)
    const wanted = () => {
      let n = 0;
      C.forEachLoaded((c) => {
        if (c.wantLod >= 0) n++;
      });
      return n;
    };
    const tour = [[0, 0], [-700, -2970], [-4400, -250], [3400, -2400], [-1480, -5780], [1500, 6000],
      [6700, -2700], [4000, 1420], [-6000, 3000], [5550, -820], [-2300, -2150], [0, 0]];
    // baseline: the start rendered once (earlier scenarios leave other GPU state behind)
    G.debug.teleport(0, 0);
    G.debug.advance(0.1, { render: true });
    for (const [x, z] of tour) {
      G.debug.teleport(x, z);
      if (x === 0 && z === 0) G.debug.advance(0.1, { render: true });
      const s = C.stats();
      res.tele.push({ x, z, wanted: wanted(), ready: C.isReady(x, z), alive: s.alive, cap: s.capacity, pending: s.pending, geos: G.renderer.info().geometries });
    }
    // fly east → west across the island at 150 m/s, 0.1 s steps (real-time job budget)
    const src = { pos: { x: 3600, z: -1000 }, velocity: { x: -150, z: 0 } };
    C.follow(src);
    let under = 0;
    let ahead = 0;
    let maxAlive = 0;
    let steps = 0;
    for (let t = 0; t < 40; t++) {
      src.pos.x += src.velocity.x * 0.1;
      G.debug.advance(0.1, { render: (t & 7) === 0 });
      const c = C.at(src.pos.x, src.pos.z);
      if (c && c.lod >= 0 && c.lod <= 1) under++;
      const a = C.at(src.pos.x - 300, src.pos.z);
      if (a && a.wantLod >= 0 && a.wantLod <= 1) ahead++;
      maxAlive = Math.max(maxAlive, C.stats().alive);
      steps++;
    }
    const s = C.stats();
    res.flight = { steps, under, ahead, maxAlive, cap: s.capacity, lookahead: s.ahead, promoted: s.promotedUnloads, geos: G.renderer.info().geometries };
    // a starved job budget (a slow / busy device): the rings run ahead of the generation, so
    // chunks are created and abandoned before their first load — none of them may stay alive
    const budget = G.jobs.budgetMs;
    G.jobs.budgetMs = 0.01;
    try {
      for (let t = 0; t < 12; t++) {
        src.pos.x += src.velocity.x * 0.1;
        G.debug.advance(0.1, { render: false });
      }
    } finally {
      G.jobs.budgetMs = budget;
    }
    C.follow(null);
    G.debug.teleport(0, 0);
    G.debug.advance(0.1, { render: true });
    const b = C.stats();
    res.back = { wanted: wanted(), alive: b.alive, loaded: b.loaded, pending: b.pending, geos: G.renderer.info().geometries, ready: C.isReady(0, 0) };
    return res;
  });
  for (const v of st.tele) {
    h.assert(v.ready && v.pending === 0 && v.alive <= v.cap, 'teleport ' + v.x + ',' + v.z + ': ready, settled, bounded (' + JSON.stringify(v) + ')');
  }
  const f = st.flight;
  h.assert(f.lookahead > 250, 'fast travel looks ahead (' + f.lookahead + ' m)');
  h.assert(f.ahead === f.steps, 'chunks 300 m ahead are targeted for near LODs during the flight (' + f.ahead + '/' + f.steps + ')');
  h.assert(f.under >= f.steps * 0.9, 'the ground under a 150 m/s flight has near terrain (' + f.under + '/' + f.steps + ')');
  h.assert(f.maxAlive <= f.cap * 1.15, 'chunk memory stays bounded during the flight (' + f.maxAlive + ' ≤ ' + f.cap + ')');
  const t0 = st.tele[0];
  // settled (no pending work) → every alive chunk holds content: abandoned chunk objects leak
  h.assert(st.back.pending === 0 && st.back.alive === st.back.loaded, 'back at the start: settled, no abandoned chunk objects (' + JSON.stringify(st.back) + ')');
  h.assert(st.back.ready && Math.abs(st.back.wanted - t0.wanted) <= 2 && st.back.alive <= t0.alive + 24 && st.back.geos <= t0.geos + 6, 'back at the start: same chunk count / no geometry leak (' + JSON.stringify(st.back) + ' vs ' + JSON.stringify(t0) + ')');
  h.log('streaming: flight ' + JSON.stringify(f) + ', tour alive ' + st.tele.map((v) => v.alive).join('/'));
};
