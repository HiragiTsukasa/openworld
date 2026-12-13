// Smoke scenario: road meshes and colliders (world module, stage 3).
//   - pooled batches: few road draw calls; the far road field (terrain-painted) is built in the
//     layout of the quality preset, and its layouts reconstruct a street as the shader reads them
//   - colliders agree with world.groundAt: carriageway hits within 3 cm (and no terrain collider
//     above a road), raised sidewalks at heightAt + 15 cm, at downtown / spawn / mountain sites
//   - bridge decks carry a collider at the deck height (walkable); groundAt(refY) agrees
//   - streaming stress: 6 km along a route at 60 m/s; build slices stay short, the pools stay
//     bounded and the chunks around the traveller keep their road meshes
export default async (page, h) => {
  const base = await h.evalG((G) => {
    const rm = G.roadmesh;
    const st = rm.stats();
    const Q = G.quality;
    const small = Q.get('atlasSize') < 0.99;
    // the layout the quality asks for (see roadmesh.js sdfPlan)
    const want = Q.level === 'low' ? ['rg+delta', 2048, 2048] : small ? ['split', 4096, 2048] : ['rg', 4096, 4096];
    return { ok: !!rm, sdf: st.sdfMs, sdfSize: st.sdfSize, walk: st.sdfWalkSize, layout: st.sdfLayout, minHalf: st.sdfMinHalf, want, batches: Object.keys(st.batches).length, self: rm.sdfSelfTest() };
  });
  h.assert(base.ok && base.batches >= 8, 'roadmesh pools its meshes in per-material batches (' + base.batches + ')');
  h.assert(base.sdfSize >= 2048, 'the far road field is built for the terrain (' + base.sdfSize + '², ' + base.sdf + ' ms)');
  h.assert(base.layout === base.want[0] && base.sdfSize === base.want[1] && base.walk === base.want[2], 'road field layout follows the quality: ' + base.layout + ' ' + base.sdfSize + ' / ' + base.walk + ' (expected ' + base.want.join(' ') + ')');
  h.assert((base.minHalf > 0) === (base.layout === 'rg+delta'), 'only the low preset paints narrow streets wider (' + base.minHalf + ' m)');
  // the field layouts read back like the shader does: a 6.5 m street is solid at 4 m texels, breaks
  // up at plain 8 m texels (why phones on medium keep the 4 m carriageway field) and is solid again
  // with the minimum painted width of the low preset; the sidewalk edge from carriageway +
  // difference field is as exact as the carriageway
  const sf = base.self;
  h.assert(sf.fineGaps === 0 && sf.lowGaps === 0, 'painted carriageway is continuous (gaps: 4 m field ' + sf.fineGaps + ', low preset ' + sf.lowGaps + ')');
  h.assert(sf.coarseGaps > 0.1, 'a plain 8 m field cannot hold a 6.5 m carriageway (gaps ' + sf.coarseGaps.toFixed(2) + ')');
  h.assert(sf.splitErr < 0.4 && sf.lowWalkErr < 0.2, 'sidewalk edge from the difference field (error ' + sf.splitErr.toFixed(2) + ' m, low width error ' + sf.lowWalkErr.toFixed(2) + ' m; plain 8 m field ' + sf.coarseErr.toFixed(2) + ' m)');

  const sites = [
    ['downtown', 11.5, 54],
    ['spawn', 1131, 1025],
    ['mountain', 1500, -2640],
    ['harbour', 2842, -313],
  ];
  const tot = { road: 0, roadBad: 0, walk: 0, walkBad: 0, worst: 0, worstAt: null, walkWorst: 0, walkAt: null, above: 0 };
  for (const [name, x, z] of sites) {
    await h.evalG((G, p) => G.debug.teleport(p[0], p[1]), [x, z]);
    await h.settle();
    // collider pieces are created by jobs over a few frames
    await h.advance(1);
    const r = await h.evalG(
      (G, p) => {
        const W = G.world;
        const R = G.roads;
        const ph = G.physics;
        const groups = ph.GROUPS ? ph.GROUPS.TERRAIN : undefined;
        let seed = 12345 + Math.round(p.x * 7 + p.z * 13);
        const rnd = () => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        const near = R.segments.filter((s) => !s.bridge && s.type !== 'runway' && s.type !== 'taxiway' && s.strip.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 140));
        const o = { road: 0, roadBad: 0, walk: 0, walkBad: 0, worst: 0, worstAt: null, walkWorst: 0, walkAt: null, above: 0, segs: near.length };
        if (!near.length) return o;
        const down = { x: 0, y: -1, z: 0 };
        const hitY = (x, y, z) => {
          const hit = ph.raycast({ x, y: y + 4, z }, down, 12, { groups });
          return hit ? hit.point.y : NaN;
        };
        for (let i = 0; i < 400 && o.road < 50; i++) {
          const seg = near[Math.floor(rnd() * near.length)];
          const st = seg.strip;
          const k = 1 + Math.floor(rnd() * Math.max(1, st.length - 3));
          if (k + 1 >= st.length) continue;
          const t = rnd();
          const a = st[k];
          const b = st[k + 1];
          const cx = a.x + (b.x - a.x) * t;
          const cz = a.z + (b.z - a.z) * t;
          const nx = a.nx + (b.nx - a.nx) * t;
          const nz = a.nz + (b.nz - a.nz) * t;
          if (Math.hypot(cx - p.x, cz - p.z) > 150) continue;
          const med = seg.median > 0 ? seg.median * 0.5 + 0.4 : 0;
          const span = seg.half - 0.4 - med;
          if (span <= 0.2) continue;
          const side = rnd() < 0.5 ? -1 : 1;
          const lat = side * (med + rnd() * span);
          const x = cx + nx * lat;
          const z = cz + nz * lat;
          const info = R.corridorAt(x, z);
          if (info.kind !== 1 || info.node) continue;
          const g = W.groundAt(x, z);
          const y = hitY(x, g, z);
          if (!(y === y)) continue;
          o.road++;
          const d = Math.abs(y - g);
          if (d > o.worst) {
            o.worst = d;
            o.worstAt = [Math.round(x), Math.round(z), seg.type, +g.toFixed(2), +y.toFixed(2)];
          }
          if (d > 0.03) o.roadBad++;
          if (y > g + 0.03) o.above++;
          // the sidewalk beside it
          if (seg.sidewalk && seg.sidewalkWidth >= 1.4) {
            const wl = side * (seg.half + 0.35 + rnd() * (seg.sidewalkWidth - 0.7));
            const wx = cx + nx * wl;
            const wz = cz + nz * wl;
            const wi = R.corridorAt(wx, wz);
            if (wi.kind !== 2 || wi.node || wi.segment !== seg) continue;
            const wg = W.groundAt(wx, wz);
            const wy = hitY(wx, wg, wz);
            if (!(wy === wy)) continue;
            o.walk++;
            const want = W.heightAt(wx, wz) + 0.15;
            const dd = Math.max(Math.abs(wy - want), Math.abs(wg - want));
            if (dd > o.walkWorst) {
              o.walkWorst = dd;
              o.walkAt = [Math.round(wx), Math.round(wz), seg.type, +want.toFixed(2), +wy.toFixed(2), +wg.toFixed(2)];
            }
            if (dd > 0.03) o.walkBad++;
          }
        }
        return o;
      },
      { x, z },
    );
    h.assert(r.road >= 20, name + ': enough road samples near the player (' + r.road + ' on ' + r.segs + ' segments)');
    tot.road += r.road;
    tot.roadBad += r.roadBad;
    tot.walk += r.walk;
    tot.walkBad += r.walkBad;
    tot.above += r.above;
    if (r.worst > tot.worst) {
      tot.worst = r.worst;
      tot.worstAt = r.worstAt;
    }
    if (r.walkWorst > tot.walkWorst) {
      tot.walkWorst = r.walkWorst;
      tot.walkAt = r.walkAt;
    }
  }
  h.assert(tot.road >= 150 && tot.roadBad === 0, 'road colliders match world.groundAt within 3 cm (' + tot.roadBad + ' of ' + tot.road + ' off, worst ' + tot.worst.toFixed(3) + ' m ' + JSON.stringify(tot.worstAt) + ')');
  h.assert(tot.above === 0, 'no collider above the road surface (' + tot.above + ')');
  h.assert(tot.walk >= 30 && tot.walkBad <= tot.walk * 0.02, 'sidewalks stand 15 cm above the road; collider and groundAt agree (' + tot.walkBad + ' of ' + tot.walk + ' off, worst ' + tot.walkWorst.toFixed(3) + ' ' + JSON.stringify(tot.walkAt) + ')');

  // ---- bridge deck ----------------------------------------------------------------------------
  const deckAt = await h.evalG((G) => {
    const b = G.roads.bridges.find((q) => q.kind === 'suspension') || G.roads.bridges[0];
    const st = b.segment.strip;
    const q = st[Math.floor(st.length * 0.2)];
    return { x: q.x + q.nx * 2, y: q.y, z: q.z + q.nz * 2, name: b.name };
  });
  await h.evalG((G, p) => G.debug.teleport(p.x, p.z, p.y + 1), deckAt);
  await h.settle();
  await h.advance(1);
  const deck = await h.evalG((G, p) => {
    const hit = G.physics.raycast({ x: p.x, y: p.y + 3, z: p.z }, { x: 0, y: -1, z: 0 }, 10, { groups: G.physics.GROUPS ? G.physics.GROUPS.TERRAIN : undefined });
    const g = G.world.groundAt(p.x, p.z, p.y + 0.5);
    const pl = G.player && G.player.pos ? G.player.pos.y : NaN;
    return { hit: hit ? hit.point.y : null, g, pl };
  }, deckAt);
  h.assert(deck.hit !== null && Math.abs(deck.hit - deckAt.y) < 0.05, 'the bridge deck has a collider at the deck height (' + deckAt.name + ': deck ' + deckAt.y.toFixed(2) + ', hit ' + deck.hit + ')');
  h.assert(Math.abs(deck.g - deckAt.y) < 0.05, 'groundAt(x, z, refY) on the deck returns the deck (' + deck.g.toFixed(2) + ' vs ' + deckAt.y.toFixed(2) + ')');
  h.assert(Math.abs(deck.pl - deckAt.y) < 1.5, 'the player stands on the deck (' + (deck.pl === deck.pl ? deck.pl.toFixed(2) : deck.pl) + ')');

  // ---- streaming stress: 6 km at 60 m/s ---------------------------------------------------------
  const route = await h.evalG((G) => {
    const r = G.roads.findPath(11.5, 54, 1500, -2640);
    if (!r) return null;
    const P = r.points;
    const out = [[P[0].x, P[0].y, P[0].z]];
    let L = 0;
    for (let i = 1; i < P.length && L < 6000; i++) {
      L += Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
      out.push([P[i].x, P[i].y, P[i].z]);
    }
    return { pts: out, L };
  });
  h.assert(route && route.L > 3000, 'a long route for the streaming run (' + (route ? Math.round(route.L) : 0) + ' m)');
  if (!route) return;
  const streamRun = async () => {
    await h.evalG((G, p) => G.debug.teleport(p[0], p[2]), route.pts[0]);
    await h.settle();
    await h.evalG((G, pts) => {
      G.roadmesh.resetStats();
      // per-frame stepping state kept on window between the eval calls
      window.__rmRun = { pts, i: 1, t: 0, frames: 0, notReady: 0, frameMax: 0, src: { pos: { x: pts[0][0], z: pts[0][2] }, velocity: { x: 0, z: 0 } } };
      // pool grows are counted over the run (earlier scenarios may have visited bigger districts)
      const g0 = {};
      for (const [n, b] of Object.entries(G.roadmesh.stats().batches)) g0[n] = b.grows;
      window.__rmRun.g0 = g0;
      // a traveller the streaming follows (the player stays put)
      G.chunks.follow(window.__rmRun.src);
    }, route.pts);
    let done = false;
    while (!done) {
      done = await h.evalG((G) => {
        const S = window.__rmRun;
        const P = S.pts;
        const step = 60 / 30;
        const segLen = (i) => Math.hypot(P[i][0] - P[i - 1][0], P[i][2] - P[i - 1][2]) || 1e-3;
        for (let f = 0; f < 300; f++) {
          S.t += step;
          while (S.i < P.length && S.t > segLen(S.i)) {
            S.t -= segLen(S.i);
            S.i++;
          }
          if (S.i >= P.length) return true;
          const a = P[S.i - 1];
          const b = P[S.i];
          const l = segLen(S.i);
          const u = Math.min(1, S.t / l);
          const x = a[0] + (b[0] - a[0]) * u;
          const z = a[2] + (b[2] - a[2]) * u;
          S.src.pos.x = x;
          S.src.pos.z = z;
          S.src.velocity.x = ((b[0] - a[0]) / l) * 60;
          S.src.velocity.z = ((b[2] - a[2]) / l) * 60;
          const t0 = performance.now();
          G.frame(1 / 30, false);
          const ms = performance.now() - t0;
          if (ms > S.frameMax) S.frameMax = ms;
          S.frames++;
          const c = G.chunks.at(x, z);
          const d = c && c.data && c.data.roadmesh;
          if (!d || d.lod !== 0) S.notReady++;
        }
        return false;
      });
    }
    const run = await h.evalG((G) => {
      const S = window.__rmRun;
      G.chunks.follow(null);
      const st = G.roadmesh.stats();
      let maxV = 0;
      let grows = 0;
      let comp = 0;
      const growBy = {};
      for (const [n, b] of Object.entries(st.batches)) {
        maxV += b.maxVerts;
        const g = b.grows - ((S.g0 && S.g0[n]) || 0);
        grows = Math.max(grows, g);
        comp += b.compactions;
        if (g) growBy[n] = g;
      }
      return { frames: S.frames, notReady: S.notReady, frameMax: S.frameMax, slice: st.sliceMax, item: st.itemMax, what: st.itemWhat, slices: st.slices, long: st.slicesLong, add: st.addMs, col: st.colliderMs, maxV, grows, comp, growBy };
    });
    return run;
  };
  let run = await streamRun();
  // Wall-clock budget: at most 2 % of the slices over 6 ms, none over 60 ms (GC pauses and a busy
  // test machine are tolerated; the island's denser road net builds more pieces per chunk than the
  // stand-in). A run over budget must reproduce: a machine that was preempted mid-slice is not the
  // road builder's doing, a heavy build step is slow again on the second pass.
  const overBudget = (r) => !(r.long <= Math.max(3, r.slices * 0.02) && r.slice < 60 && r.col < 20);
  if (run.frames > 1000 && overBudget(run)) {
    h.log('build slices over budget (' + run.long + ' of ' + run.slices + ' over 6 ms, max ' + run.slice + ' ms): measuring the route again');
    const again = await streamRun();
    if (!overBudget(again) || again.long < run.long) run = again;
  }
  h.assert(run.frames > 1000, 'streaming run covered the route (' + run.frames + ' frames)');
  h.assert(run.notReady <= run.frames * 0.04, 'road meshes are ready under the traveller (' + run.notReady + ' of ' + run.frames + ' frames without the near mesh)');
  h.log('build slices ' + run.slices + ', over 6 ms ' + run.long + ', max ' + run.slice + ' ms, longest item ' + run.item + ' ms (' + run.what + '), frame max ' + run.frameMax + ' ms');
  h.assert(!overBudget(run), 'road build slices stay short (' + run.long + ' of ' + run.slices + ' slices over 6 ms, max ' + run.slice + ' ms, item ' + run.item + ' ms ' + run.what + ', add ' + run.add + ' ms, collider piece ' + run.col + ' ms)');
  h.log('road pools ' + run.maxV + ' vertex slots, grows during the run ' + JSON.stringify(run.growBy) + ', compactions ' + run.comp);
  h.assert(run.maxV < 1.6e6, 'road pools stay bounded (' + run.maxV + ' vertex slots)');
  // start sizes are the measured steady state: the pools compact instead of growing while streaming
  h.assert(run.grows <= 2, 'road pools rarely grow (' + JSON.stringify(run.growBy) + ')');
};
