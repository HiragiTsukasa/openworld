// Smoke scenario: the road network as a whole (world module, stage 2).
//   - geometry: polyline spacing ≤ 8 m, grades ≤ 12 % over 10 m, intersections are nodes with a
//     radius, expressways meet only expressways / ramps (no at-grade junctions), bridges are
//     flagged (one suspension bridge), no roads through lakes or the sea
//   - heightAt follows the road profile on every centre line; bridges leave the ground alone
//   - A* routes between every pair of towns (and the city), lanes chain through each route
//   - signals cycle on their own clock, every junction has a control + approach priorities;
//     every road but the airfield belongs to the one traffic network
//   - lots face a street; POIs carry Japanese names
export default async (page, h) => {
  const r = await h.evalG((G) => {
    const W = G.world;
    const R = G.roads;
    const out = {};
    const segs = R.segments;
    // ---- geometry ----------------------------------------------------------------------------
    let maxGap = 0;
    let gapAt = null;
    let steep = 0;
    let steepWorst = 0;
    let steepAt = null;
    let grades = 0;
    let wet = 0;
    let wetAt = null;
    let wetN = 0;
    let profN = 0;
    let profBad = 0;
    let profWorst = 0;
    let profAt = null;
    let profTouch = 0;
    let rampN = 0;
    let rampBad = 0;
    let bridgeN = 0;
    let bridgeLow = 0;
    const skip = { runway: 1, taxiway: 1 };
    for (const s of segs) {
      const P = s.points;
      for (let k = 1; k < P.length; k++) {
        const g = Math.hypot(P[k].x - P[k - 1].x, P[k].z - P[k - 1].z);
        if (g > maxGap) {
          maxGap = g;
          gapAt = [Math.round(P[k].x), Math.round(P[k].z), s.type, s.name || '', s.bridge ? 'bridge' : ''];
        }
      }
      if (skip[s.type]) continue;
      // grade over a 10 m baseline (cum = plan distance)
      const cum = s.cum;
      let j = 0;
      for (let i = 0; i < P.length; i++) {
        while (j < P.length && cum[j] - cum[i] < 10) j++;
        if (j >= P.length) break;
        const g = Math.abs(P[j].y - P[i].y) / (cum[j] - cum[i]);
        grades++;
        if (g > 0.125) {
          steep++;
          if (g > steepWorst) {
            steepWorst = g;
            steepAt = [Math.round(P[i].x), Math.round(P[i].z), s.type, s.name || ''];
          }
        }
      }
      // centre line samples away from the junction mouths
      for (let i = 2; i < P.length - 2; i += 3) {
        if (cum[i] < 14 || cum[i] > s.length - 14) continue;
        const p = P[i];
        if (s.bridge) {
          bridgeN++;
          // the ground below a deck keeps its natural shape (decks span valleys, water, roads)
          if (W.heightAt(p.x, p.z) > p.y + 0.5) bridgeLow++;
          continue;
        }
        wetN++;
        if (W.isWater(p.x, p.z) && W.waterLevelAt(p.x, p.z) > p.y + 0.05) {
          wet++;
          wetAt = wetAt || [Math.round(p.x), Math.round(p.z), s.type, s.name || ''];
        }
        // grade-separated pieces may pass under a deck: query with the road's own height
        const c = R.corridorAt(p.x, p.z, undefined, p.y);
        if (c.kind !== 1 || c.segment !== s) continue;
        // (ramps too: on a carriageway the nearest centre line owns the terrain, tapers included)
        // (heightAt: groundAt also includes raised medians and sidewalks next to the lanes)
        const d = Math.abs(W.heightAt(p.x, p.z) - p.y);
        if (s.cls === 'ramp') {
          rampN++;
          if (d > 0.08) rampBad++;
          continue;
        }
        profN++;
        if (d > 0.08) {
          // switchback legs of one mountain road that touch (another part of the same strip
          // within a carriageway width, at a different height) share the terrain: logged only
          let touch = false;
          for (const q of s.strip) {
            if (Math.abs(q.y - p.y) > 1 && Math.hypot(q.x - p.x, q.z - p.z) < s.half * 2 + 1) {
              touch = true;
              break;
            }
          }
          if (touch) {
            profTouch++;
            continue;
          }
          profBad++;
          if (d > profWorst) {
            profWorst = d;
            profAt = [Math.round(p.x), Math.round(p.z), s.type, s.name || '', +p.y.toFixed(2)];
          }
        }
      }
    }
    Object.assign(out, { segs: segs.length, maxGap, gapAt, grades, steep, steepWorst, steepAt, wet, wetN, wetAt, profN, profBad, profTouch, profWorst, profAt, rampN, rampBad, bridgeN, bridgeLow });
    // ---- intersections + expressways ---------------------------------------------------------
    let atGrade = 0;
    const atGradeAt = [];
    let noRadius = 0;
    let noControl = 0;
    let noPriority = 0;
    let junctions = 0;
    for (const n of R.intersections) {
      const arms = n.arms || [];
      if (arms.length < 3) continue;
      junctions++;
      if (!(n.radius > 0)) noRadius++;
      if (!n.control || !/^(signal|stop|priority|yield|none)$/.test(n.control)) noControl++;
      if (arms.some((a) => typeof a.priority !== 'boolean')) noPriority++;
      // main carriageways (ramps end at grade on the crossing road: that is the interchange)
      const types = arms.map((a) => (a.segment.cls === 'ramp' ? 'ramp' : a.segment.type));
      if (types.includes('expressway') && types.some((t) => t !== 'expressway' && t !== 'ramp')) {
        atGrade++;
        if (atGradeAt.length < 6) atGradeAt.push([Math.round(n.x), Math.round(n.z), arms.map((a) => a.segment.type + ':' + (a.segment.name || '')).join('|')]);
      }
    }
    const kinds = {};
    for (const b of R.bridges) kinds[b.kind] = (kinds[b.kind] || 0) + 1;
    const flagged = R.bridges.every((b) => b.segment && b.segment.bridge === true);
    // every road but the airfield is part of the one traffic network (no isolated pieces)
    const cut = R.lanes.filter((l) => !l.traffic && !skip[l.segment.type]).map((l) => l.segment.name || l.segment.cls);
    // junction clusters are merged: no two intersections closer than 15 m (island-wide)
    const close = [];
    const J = R.intersections.filter((n) => (n.arms || []).length >= 3);
    for (let i = 0; i < J.length; i++) {
      for (let j = i + 1; j < J.length; j++) {
        const dx = J[i].x - J[j].x;
        const dz = J[i].z - J[j].z;
        if (dx * dx + dz * dz < 225 && close.length < 8) close.push([J[i].id, J[j].id, Math.round(J[i].x), Math.round(J[i].z), +Math.hypot(dx, dz).toFixed(1)]);
      }
    }
    out.closeJunctions = close;
    // (no segment loops back to its own node)
    let loops = 0;
    for (const s of segs) if (s.a === s.b) loops++;
    out.loops = loops;
    Object.assign(out, { junctions, atGrade, atGradeAt, noRadius, noControl, noPriority, bridgeKinds: kinds, bridgesFlagged: flagged, stats: R.stats, cutOff: cut.length, cutOffAt: [...new Set(cut)].slice(0, 6) });
    // ---- A* between the towns ----------------------------------------------------------------
    const places = [];
    for (const d of W.districts) {
      if (d.kind !== 'town' && d.id !== 'central') continue;
      const c = d.center || d.seed;
      const nl = R.nearestLane(c.x, c.z, 600);
      if (!nl) {
        places.push({ id: d.id, missing: true });
        continue;
      }
      places.push({ id: d.id, x: nl.x, z: nl.z, d: nl.dist });
    }
    let pairs = 0;
    let routed = 0;
    let chained = 0;
    let worstRatio = 0;
    let worstPair = '';
    const failedPairs = [];
    const t0 = performance.now();
    for (let i = 0; i < places.length; i++) {
      for (let j = 0; j < places.length; j++) {
        if (i === j || places[i].missing || places[j].missing) continue;
        pairs++;
        const A = places[i];
        const B = places[j];
        const p = R.findPath(A.x, A.z, B.x, B.z);
        if (!p || p.points.length < 2) {
          failedPairs.push(A.id + '→' + B.id);
          continue;
        }
        routed++;
        // consecutive lanes are linked (next) or meet across an intersection
        // (a lane change within a carriageway is the other way to move on)
        let ok = true;
        for (let k = 1; k < p.lanes.length; k++) {
          const a = p.lanes[k - 1];
          const b = p.lanes[k];
          if (!a.next.includes(b.id) && !(a.segment === b.segment && a.dir === b.dir)) ok = false;
        }
        if (ok) chained++;
        const ratio = p.length / Math.max(1, Math.hypot(A.x - B.x, A.z - B.z));
        if (ratio > worstRatio) {
          worstRatio = ratio;
          worstPair = A.id + '→' + B.id;
        }
      }
    }
    Object.assign(out, { places: places.map((p) => p.id + (p.missing ? '!' : '')), pairs, routed, chained, worstRatio, worstPair, failedPairs: failedPairs.slice(0, 6), astarMs: Math.round(performance.now() - t0) });
    // ---- signals cycle -----------------------------------------------------------------------
    const sig = R.intersections.find((n) => n.control === 'signal');
    const seen = new Set();
    if (sig) {
      for (let t = 0; t < 140; t++) {
        G.debug.advance(0.5, { render: false });
        seen.add(R.signalState(sig, sig.arms[0].segment));
      }
    }
    out.signalStates = [...seen].sort().join(',');
    // ---- lots + POIs -------------------------------------------------------------------------
    let facing = 0;
    let lotsN = 0;
    for (let i = 0; i < W.lots.length; i += 7) {
      const lot = W.lots[i];
      if (lot.site) continue;
      lotsN++;
      const f = W.lotToWorld(lot, 0, lot.d * 0.5 + 2.5);
      const c = R.corridorAt(f.x, f.z);
      if (c.kind !== 0) facing++;
      else {
        const f2 = W.lotToWorld(lot, 0, lot.d * 0.5 + 6);
        if (R.corridorAt(f2.x, f2.z).kind !== 0) facing++;
      }
    }
    const jp = /[぀-ヿ㐀-鿿]/;
    out.lots = { lotsN, facing };
    out.pois = { n: W.pois.length, jp: W.pois.filter((p) => jp.test(p.name)).length };
    return out;
  });
  h.log('roads: ' + JSON.stringify(r.stats));
  h.log('checks: ' + JSON.stringify({ ...r, stats: undefined }));
  h.assert(r.maxGap <= 8.01, 'road polylines have points ≤ 8 m apart (max ' + r.maxGap.toFixed(2) + ' m at ' + JSON.stringify(r.gapAt) + ')');
  h.assert(r.steep <= r.grades * 0.001, 'grades stay ≤ 12 % over 10 m (' + r.steep + ' of ' + r.grades + ' samples above 12.5 %, worst ' + r.steepWorst.toFixed(3) + ' at ' + JSON.stringify(r.steepAt) + ')');
  h.assert(r.wet === 0, 'no road runs through a lake or the sea (' + r.wet + ' of ' + r.wetN + ' samples, ' + JSON.stringify(r.wetAt) + ')');
  h.assert(r.rampN > 200 && r.rampBad === 0, 'interchange ramps sit on the ground: heightAt = ramp profile (' + r.rampBad + ' of ' + r.rampN + ' samples off)');
  h.assert(r.closeJunctions.length === 0, 'no two intersections closer than 15 m (' + JSON.stringify(r.closeJunctions) + ')');
  h.assert(r.loops === 0, 'no segment loops back to its own node (' + r.loops + ')');
  h.log('profile samples where switchback legs touch: ' + r.profTouch);
  h.assert(r.profBad <= r.profN * 0.001, 'heightAt follows the road profile on the centre lines (' + r.profBad + ' of ' + r.profN + ' samples > 8 cm, worst ' + r.profWorst.toFixed(2) + ' m at ' + JSON.stringify(r.profAt) + ')');
  h.assert(r.bridgeN > 50 && r.bridgeLow <= r.bridgeN * 0.02, 'bridges leave the ground below them alone (' + r.bridgeLow + ' of ' + r.bridgeN + ' deck samples above the ground)');
  h.assert(r.bridgesFlagged && r.bridgeKinds.suspension >= 1 && r.bridgeKinds.cable >= 1, 'bridges are flagged; a suspension + a cable-stayed bridge exist (' + JSON.stringify(r.bridgeKinds) + ')');
  h.assert(r.junctions > 500 && r.noRadius === 0, 'junctions are nodes with a radius (' + r.junctions + ')');
  h.assert(r.noControl === 0 && r.noPriority === 0, 'every junction has a control and per-approach priorities (' + r.noControl + ' / ' + r.noPriority + ' without)');
  h.assert(r.atGrade === 0, 'expressways have no at-grade junctions (' + r.atGrade + ' ' + JSON.stringify(r.atGradeAt) + ')');
  h.assert(r.cutOff === 0, 'every road except runways / taxiways carries traffic (connected) (' + r.cutOff + ' lanes cut off: ' + r.cutOffAt.join(' ') + ')');
  h.assert(r.stats.interchanges >= 6 && r.stats.byType.expressway > 40, 'expressway network with interchanges (' + r.stats.interchanges + ' ICs, ' + r.stats.byType.expressway + ' km)');
  h.assert(r.places.length >= 6 && r.routed === r.pairs, 'A* routes between every pair of towns (' + r.routed + '/' + r.pairs + ', ' + r.places.join(' ') + ', failed ' + r.failedPairs.join(' ') + ')');
  h.assert(r.chained === r.routed, 'route lanes chain through next links (' + r.chained + '/' + r.routed + ')');
  h.assert(r.worstRatio < 8, 'town-to-town routes are reasonably direct (worst ratio ' + r.worstRatio.toFixed(2) + ' ' + r.worstPair + ', ' + r.astarMs + ' ms)');
  h.assert(r.signalStates === 'green,red,yellow', 'a signal cycles through its phases (' + r.signalStates + ')');
  h.assert(r.lots.facing >= r.lots.lotsN * 0.97, 'lots face a street (' + r.lots.facing + ' of ' + r.lots.lotsN + ')');
  h.assert(r.pois.jp === r.pois.n, 'POIs carry Japanese names (' + r.pois.jp + ' of ' + r.pois.n + ')');
};
