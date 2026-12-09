// Vegetation scenario (G.vegetation): API, placement validity on the real island (no trees /
// plants on roads, sidewalks, in buildings or in water; street trees only on raised medians),
// deterministic chunk data, bounded draw calls / instances, trunk colliders matching the trees,
// burnAt / fuelAt, breakable trees felled by an explosion ('prop:break'), quality switching and
// a memory plateau over a round trip.

export const timeout = 480;

export default async (page, h) => {
  // ---- forest ----------------------------------------------------------------------------------
  const start = await h.evalG((G) => {
    G.debug.setTime(11);
    const V = G.vegetation;
    const p = V.find('forest');
    if (!p) return null;
    G.player.teleport(p.x, NaN, p.z, 0);
    G.debug.settle(30000);
    G.debug.advance(1, { render: true });
    G.debug.settle(30000);
    G.debug.advance(0.5, { render: true });
    return { p, stats: V.stats() };
  });
  h.assert(start && start.p, 'found a forest');
  h.log('forest ' + JSON.stringify(start.stats));

  const api = await h.evalG((G) => {
    const V = G.vegetation;
    const need = ['treesNear', 'densityAt', 'burnAt', 'fuelAt', 'setDensity', 'breakAt', 'stats', 'find'];
    const provs = G.chunks && G.chunks.providers ? Array.from(G.chunks.providers, (p) => p.name || p) : null;
    return { missing: need.filter((k) => typeof V[k] !== 'function'), provs };
  });
  h.assert(api.missing.length === 0, 'G.vegetation API complete (missing ' + api.missing.join(',') + ')');
  const st = start.stats;
  h.assert(st.ready, 'vegetation rendering ready (atlas + impostors)');
  h.assert(st.trees > 500 && st.near > 10 && st.mid > 10, 'forest has trees near and mid (' + st.trees + ' / ' + st.near + ' / ' + st.mid + ')');
  h.assert(st.far > 100, 'far impostor cards present (' + st.far + ')');
  h.assert(st.drawCalls <= 45, 'vegetation draw calls bounded (' + st.drawCalls + ')');
  h.assert(st.tris < 420000, 'vegetation triangles bounded (' + st.tris + ')');

  // ---- density / trees near -------------------------------------------------------------------
  const q = await h.evalG((G) => {
    const V = G.vegetation;
    const p = G.player.pos;
    const list = V.treesNear(p, 60);
    const d = V.densityAt(p.x, p.z);
    const d2 = V.densityAt(p.x, p.z);
    const f = V.fuelAt(p.x, p.z);
    const sea = V.densityAt(G.world.islandBox.x0 - 300, G.world.islandBox.z0 - 300);
    return { n: list.length, d, d2, f, sea, first: list[0] ? Object.assign({}, list[0]) : null };
  });
  h.assert(q.n > 5, 'treesNear finds forest trees (' + q.n + ')');
  h.assert(q.d === q.d2 && q.d > 0 && q.d <= 1, 'densityAt deterministic and positive in a forest (' + q.d + ')');
  h.assert(q.sea === 0, 'no tree density at sea');
  h.assert(q.f > 0 && q.f <= 1, 'fuelAt in range (' + q.f + ')');
  h.assert(q.first && typeof q.first.species === 'string' && q.first.height > 0, 'treesNear entries describe trees');

  // ---- placement validity (forest + city park + arterial) ------------------------------------
  const validity = async (kind) =>
    h.evalG(
      (G, kind) => {
        const V = G.vegetation;
        let p = G.player.pos;
        const W = G.world;
        // landmark footprints (lots, lotless and lmv_* virtual sites) and the crater floor
        const lms = (G.landmarks && G.landmarks.list) || [];
        const crater = W.sites && W.sites.crater;
        if (kind === 'crater' || kind === 'landmark') {
          let at = null;
          if (kind === 'crater' && crater) at = { x: crater.x + 245, z: crater.z };
          if (kind === 'landmark') {
            const r = lms.find((q) => q.virtual && q.w > 0) || lms.find((q) => q.lotless && q.w > 0);
            if (r) at = { x: r.cx + r.w / 2 + 6, z: r.cz };
          }
          if (!at) return { kind, skipped: true };
          G.player.teleport(at.x, NaN, at.z, 0);
          G.debug.settle(30000);
          G.debug.advance(0.5, { render: true });
          G.debug.settle(30000);
          p = G.player.pos;
        } else if (kind !== 'here') {
          const f = V.find(kind);
          if (!f) return { kind, skipped: true };
          G.player.teleport(f.x, NaN, f.z, 0);
          G.debug.settle(30000);
          G.debug.advance(0.5, { render: true });
          G.debug.settle(30000);
          p = G.player.pos;
        }
        const corr = { kind: 0 };
        const inLandmark = (x, z) => {
          for (const r of lms) {
            if (!(r.w > 0 && r.d > 0)) continue;
            const dx = x - r.cx;
            const dz = z - r.cz;
            if (dx * dx + dz * dz > (r.w * r.w + r.d * r.d) / 4) continue;
            const c = Math.cos(r.yaw || 0);
            const s = Math.sin(r.yaw || 0);
            if (Math.abs(dx * c - dz * s) < r.w / 2 && Math.abs(dx * s + dz * c) < r.d / 2) return r.key || r.type || 'landmark';
          }
          return null;
        };
        const tmp = { x: 0, y: 0, z: 0 };
        const bad = [];
        let trees = 0, plants = 0;
        const check = (x, y, z, sp, isPlant) => {
          const c = G.roads && G.roads.corridorAt ? G.roads.corridorAt(x, z, corr) : null;
          if (c && c.kind > 0 && !c.bridge) {
            const raised = W.groundAt(x, z) - W.heightAt(x, z) >= 0.08;
            if (!(raised && (!isPlant || sp === 'azalea'))) bad.push(['road', sp, Math.round(x), Math.round(z), c.kind]);
          }
          if (G.buildings && G.buildings.at && G.buildings.at(x, z)) bad.push(['building', sp, Math.round(x), Math.round(z)]);
          const water = sp === 'lotus' || sp === 'seaweed' || sp === 'reeds' || sp === 'rock' || sp === 'boulder' || sp === 'shells' || sp === 'drift';
          if (!water && W.isWater(x, z) && W.waterLevelAt(x, z) > y + 0.3) bad.push(['water', sp, Math.round(x), Math.round(z)]);
          if (isPlant) return;
          // trees: never inside a landmark footprint / the crater, never on street furniture
          const lm = inLandmark(x, z);
          if (lm) bad.push(['landmark', sp, Math.round(x), Math.round(z), lm]);
          if (crater && Math.hypot(x - crater.x, z - crater.z) < 220) bad.push(['crater', sp, Math.round(x), Math.round(z)]);
          if (G.props && G.props.inspect) {
            tmp.x = x;
            tmp.y = y;
            tmp.z = z;
            for (const q of G.props.inspect(tmp, 0.9)) if (!q.free && Math.hypot(q.x - x, q.z - z) < 0.9) bad.push(['prop', sp, Math.round(x), Math.round(z), q.kind]);
          }
        };
        V._visit(p.x, p.z, 230, false, (d, i) => {
          const o = i * 8, A = d.trees.data;
          check(A[o], A[o + 1], A[o + 2], V._species(d, i, false).id, false);
          trees++;
          return bad.length > 20;
        });
        V._visit(p.x, p.z, 160, true, (d, i) => {
          const o = i * 8, A = d.plants.data;
          check(A[o], A[o + 1], A[o + 2], V._species(d, i, true).id, true);
          plants++;
          return bad.length > 20;
        });
        return { kind, trees, plants, bad: bad.slice(0, 6), nbad: bad.length, stats: V.stats() };
      },
      kind,
    );
  for (const kind of ['here', 'park', 'street', 'farm', 'crater', 'landmark']) {
    const r = await validity(kind);
    if (r.skipped) {
      h.log('validity ' + kind + ': no spot');
      continue;
    }
    h.log('validity ' + kind + ' trees ' + r.trees + ' plants ' + r.plants + ' draws ' + r.stats.drawCalls + ' tris ' + r.stats.tris);
    h.assert(r.nbad === 0, 'no vegetation on roads / in buildings / in water, no tree on props / in landmark sites at ' + kind + ' (' + JSON.stringify(r.bad) + ')');
    h.assert(r.stats.drawCalls <= 45, 'draw calls bounded at ' + kind + ' (' + r.stats.drawCalls + ')');
  }

  // ---- determinism: regenerate a loaded chunk on a scratch record ------------------------------
  const det = await h.evalG((G) => {
    const V = G.vegetation;
    const p = G.player.pos;
    let real = null;
    for (const d of V.datas) {
      if (d.trees && d.trees.n > 0 && Math.abs(d.x0 + 128 - p.x) < 260 && Math.abs(d.z0 + 128 - p.z) < 260) {
        real = d;
        break;
      }
    }
    if (!real) return null;
    const fake = { cx: real.cx, cz: real.cz, key: -7, data: {} };
    const gen = V.provider.setLOD(fake, 1, -1);
    let guard = 0;
    while (!gen.next().done && guard++ < 1e6);
    G.jobs.flush(20000);
    const a = real.trees, b = fake.data.vegetation && fake.data.vegetation.trees;
    let same = !!b && a.n === b.n;
    if (same) for (let i = 0; i < a.n * 8; i++) if (i % 8 !== 1 && a.data[i] !== b.data[i]) (same = false), (i = 1e9);
    const r = { n: a.n, m: b ? b.n : -1, same };
    const g2 = V.provider.setLOD(fake, -1, 1);
    while (!g2.next().done);
    return r;
  });
  h.assert(det && det.same, 'tree records deterministic per chunk (' + JSON.stringify(det) + ')');

  // ---- colliders match trunks --------------------------------------------------------------------
  const col = await h.evalG((G) => {
    const V = G.vegetation;
    const f = V.find('forest');
    G.player.teleport(f.x, NaN, f.z, 0);
    G.debug.settle(30000);
    G.debug.advance(1, { render: true });
    const list = V.colliderList();
    const tmp = [];
    let miss = 0, trees = 0;
    for (const c of list) {
      if (c.rock) continue;
      trees++;
      V.treesNear({ x: c.x, z: c.z }, 0.05, tmp);
      const t = tmp[0];
      if (!t || Math.abs(t.radius - c.r) > 0.02 || c.y < t.y || c.y > t.y + 6) miss++;
    }
    const p = G.player.pos;
    const near = V.treesNear(p, 25).filter((t) => t.radius > 0).length;
    return { n: list.length, trees, miss, near };
  });
  h.log('colliders ' + JSON.stringify(col));
  h.assert(col.trees > 0 || col.near === 0, 'trunk colliders exist around the player');
  h.assert(col.miss === 0, 'every trunk collider sits on a tree with its radius (' + col.miss + ' misses)');

  // ---- burn / fuel -----------------------------------------------------------------------------
  const burn = await h.evalG((G) => {
    const V = G.vegetation;
    const list = V.treesNear(G.player.pos, 40).filter((t) => !t.burnt && t.species !== 'stump' && t.species !== 'cactus');
    if (!list.length) return null;
    const t = list[0];
    const before = V.fuelAt(t.x, t.z);
    const n = V.burnAt({ x: t.x, y: t.y, z: t.z }, 3);
    const after = V.fuelAt(t.x, t.z);
    const again = V.treesNear({ x: t.x, z: t.z }, 0.05)[0];
    G.debug.advance(0.3, { render: true });
    return { n, before, after, burnt: again && again.burnt };
  });
  h.assert(burn && burn.n > 0 && burn.burnt, 'burnAt blackens trees (' + JSON.stringify(burn) + ')');
  h.assert(burn.after < burn.before, 'fuel drops after burning (' + burn.before + ' → ' + burn.after + ')');

  // ---- breakable trees: explosion fells them as dynamic bodies -----------------------------------
  const brk = await h.evalG((G) => {
    const V = G.vegetation;
    const breakable = { bamboo: 1, birch: 1, maple: 1, cactus: 1, dead: 1, fruit: 1, street: 1, palm: 1 };
    let t = null;
    for (const r of [60, 140, 220]) {
      t = V.treesNear(G.player.pos, r).find((e) => breakable[e.species] && !e.broken);
      if (t) break;
    }
    if (!t) return { skipped: true };
    let ev = 0;
    const off = G.events.on('prop:break', () => ev++);
    const before = V.stats().falling;
    G.events.emit('explosion', { pos: { x: t.x + 0.5, y: t.y + 1, z: t.z }, radius: 5, damage: 200 });
    G.debug.advance(1.5, { render: true });
    if (typeof off === 'function') off();
    else if (G.events.off) G.events.off('prop:break');
    const after = V.treesNear({ x: t.x, z: t.z }, 0.05)[0];
    return { ev, before, falling: V.stats().falling, broken: after && after.broken, species: t.species };
  });
  if (brk.skipped) h.log('no breakable tree near the forest spot');
  else {
    h.assert(brk.broken && brk.ev > 0, 'explosion fells a breakable tree with prop:break (' + JSON.stringify(brk) + ')');
    h.assert(brk.falling > brk.before, 'felled tree becomes a dynamic body');
  }

  // ---- interactions: shake a palm (coconuts), harvest a crop ---------------------------------------
  const ix = await h.evalG((G) => {
    const V = G.vegetation;
    const out = {};
    const act = (kind) => {
      V._updateInteractions();
      const e = (V._ix || []).find((q) => q.target && q.target.kind === kind);
      const list = e ? e.getInteractions(G.player) : [];
      if (list[0]) list[0].action(G.player);
      return list[0] ? list[0].label : null;
    };
    const beach = V.find('palm');
    if (beach) {
      G.player.teleport(beach.x, NaN, beach.z, 0);
      G.debug.settle(30000);
      G.debug.advance(0.3, { render: true });
      const palm = V.treesNear(G.player.pos, 120).find((t) => t.species === 'palm' && !t.broken);
      if (palm) {
        G.player.teleport(palm.x + 1.2, NaN, palm.z, 0);
        G.debug.advance(0.3, { render: true });
        out.palmLabel = act('palm');
        G.debug.advance(1, { render: true });
        out.coconuts = V.stats().coconuts;
      }
    }
    const farm = V.find('farm');
    if (farm) {
      G.player.teleport(farm.x, NaN, farm.z, 0);
      G.debug.settle(30000);
      G.debug.advance(0.3, { render: true });
      let crop = null;
      V._visit(G.player.pos.x, G.player.pos.z, 150, true, (d, i) => {
        const sp = V._species(d, i, true);
        if (sp.fruit && !(d.pflags[i] & 8)) crop = { d, i, x: d.plants.data[i * 8], z: d.plants.data[i * 8 + 2] };
        return !!crop;
      });
      if (crop) {
        G.player.teleport(crop.x + 0.6, NaN, crop.z, 0);
        G.debug.advance(0.3, { render: true });
        out.cropLabel = act('crop');
        out.cropGone = !!(crop.d.pflags[crop.i] & 8);
      }
    }
    return out;
  });
  h.log('interactions ' + JSON.stringify(ix));
  if (ix.palmLabel) h.assert(ix.coconuts > 0, 'shaking a palm drops coconuts');
  if (ix.cropLabel) h.assert(ix.cropGone, 'harvesting removes the crop');

  // ---- quality switching -------------------------------------------------------------------------
  const ql = await h.evalG((G) => {
    const out = {};
    const prev = G.quality.level;
    for (const lvl of ['low', 'medium', 'high']) {
      G.quality.set(lvl);
      G.debug.advance(0.5, { render: true });
      out[lvl] = G.vegetation.stats();
    }
    // later scenarios measure budgets at the suite's quality
    G.quality.set(prev);
    G.debug.advance(0.3, { render: true });
    return { low: out.low.grass, lowDraws: out.low.drawCalls, high: out.high.grass, highDraws: out.high.drawCalls };
  });
  h.log('quality ' + JSON.stringify(ql));
  h.assert(ql.low === 0, 'no grass field on low quality');

  // ---- memory plateau: round trip ------------------------------------------------------------------
  const mem = await h.evalG((G) => {
    const V = G.vegetation;
    const spots = ['forest', 'park', 'farm', 'forest'].map((k) => V.find(k)).filter(Boolean);
    const rows = [];
    for (let r = 0; r < 2; r++) {
      for (const s of spots) {
        G.player.teleport(s.x, NaN, s.z, 0);
        G.debug.settle(30000);
        G.debug.advance(0.5, { render: true });
        const st = V.stats();
        let cap = 0;
        for (const p of V.pools.values()) cap += p.cap;
        rows.push({ chunks: st.chunks, trees: st.trees, plants: st.plants, col: st.colliders, cap, far: V.farCards ? V.farCards.cap : 0 });
      }
    }
    return rows;
  });
  const half = mem.length / 2;
  const a = mem[half - 1], b = mem[mem.length - 1];
  h.log('memory ' + JSON.stringify([a, b]));
  h.assert(b.chunks <= a.chunks * 1.25 + 10 && b.trees <= a.trees * 1.25 + 2000, 'vegetation data plateaus over a round trip');
  h.assert(b.col < 3000, 'collider count bounded (' + b.col + ')');
  h.assert(b.cap <= a.cap * 1.5 + 4096, 'instance pools stop growing (' + a.cap + ' → ' + b.cap + ')');
};
