// Buildings scenario: API surface, landmark lots skipped, footprints never on roads / sidewalks,
// colliders vs. the visual footprints (raycasts) and inside their lots, walkable roofs, doors,
// breakable glass, deterministic regeneration after unload / reload, memory plateau over
// teleports, downtown draw-call budget. Screenshots: shots/buildings-street, buildings-night.

export const timeout = 480;

export default async (page, h) => {
  await h.evalG((G) => {
    G.debug.setTime(12);
    G.debug.teleport(0, 0);
  });
  await h.settle();

  // ---- API ---------------------------------------------------------------------------------------
  const api = await h.evalG(async (G) => {
    const B = G.buildings;
    if (!B) return { missing: ['G.buildings'] };
    const need = ['at', 'inChunk', 'randomRoof', 'doors', 'glassPanes', 'parkingSpots', 'breakGlass', 'plan', 'stats'];
    // the far skyline and the sign atlas are built by jobs: give them time
    for (let i = 0; i < 60 && !(B.farReady && B.atlas && B.atlas.ready); i++) {
      G.debug.advance(0.1, { render: false });
      await new Promise((r) => setTimeout(r, 0));
    }
    return {
      missing: need.filter((k) => typeof B[k] !== 'function'),
      landmarks: Array.isArray(B.LANDMARK_POI_TYPES) ? B.LANDMARK_POI_TYPES.length : 0,
      farReady: !!B.farReady,
      atlas: !!(B.atlas && B.atlas.ready),
      stats: B.stats(),
    };
  });
  h.assert(api.missing.length === 0, 'G.buildings API complete (missing: ' + api.missing.join(', ') + ')');
  h.assert(api.landmarks >= 30, 'LANDMARK_POI_TYPES exported (' + api.landmarks + ')');
  h.assert(api.farReady && api.atlas, 'far skyline + sign atlas ready (far ' + api.farReady + ', atlas ' + api.atlas + ')');
  h.assert(api.stats.chunks0 > 0 && api.stats.meshes > 0, 'LOD0 building chunks around the player (' + JSON.stringify(api.stats) + ')');
  h.log('buildings ' + JSON.stringify(api.stats));

  // ---- footprints: never on roads / sidewalks; landmark lots skipped ---------------------------------
  const fp = await h.evalG((G) => {
    const LM = new Set(G.buildings.LANDMARK_POI_TYPES);
    const out = { buildings: 0, samples: 0, bad: [], badN: 0, landmarkLots: 0, landmarkBuilt: 0, nonFinite: 0 };
    const seen = new Set();
    G.chunks.forEachLoaded((ch) => {
      for (const lot of G.world.lotsInChunk(ch.cx, ch.cz)) {
        if (seen.has(lot.id)) continue;
        seen.add(lot.id);
        if (lot.poi && LM.has(lot.poi.type)) {
          out.landmarkLots++;
          if (G.buildings.at(lot.cx, lot.cz)) out.landmarkBuilt++;
        }
      }
      for (const b of G.buildings.inChunk(ch)) {
        out.buildings++;
        const lot = b.lot;
        if (lot.poi && LM.has(lot.poi.type)) out.landmarkBuilt++;
        if (![b.x, b.z, b.height, b.roofY].every(Number.isFinite)) out.nonFinite++;
        const c = Math.cos(lot.yaw);
        const s = Math.sin(lot.yaw);
        for (const p of b.parts) {
          if (p.kind === 'spire') continue;
          for (let i = 0; i < 5; i++) {
            for (let j = 0; j < 5; j++) {
              const lx = p.x0 + 0.3 + ((p.x1 - p.x0 - 0.6) * i) / 4;
              const lz = p.z0 + 0.3 + ((p.z1 - p.z0 - 0.6) * j) / 4;
              const x = lot.cx + lx * c + lz * s;
              const z = lot.cz - lx * s + lz * c;
              out.samples++;
              const surf = G.world.surfaceAt(x, z);
              if (G.roads.isOnRoad(x, z) || surf === 'road' || surf === 'sidewalk') {
                out.badN++;
                if (out.bad.length < 6) out.bad.push(b.type + '#' + b.id + ' ' + surf + ' @' + x.toFixed(1) + ',' + z.toFixed(1));
              }
            }
          }
        }
      }
    });
    return out;
  });
  h.assert(fp.buildings > 50, 'buildings planned in the loaded chunks (' + fp.buildings + ')');
  h.assert(fp.nonFinite === 0, 'building positions / heights are finite (' + fp.nonFinite + ' bad)');
  h.assert(fp.badN === 0, 'no building footprint overlaps a road or sidewalk (' + fp.badN + ' of ' + fp.samples + ' samples: ' + fp.bad.join('; ') + ')');
  h.assert(fp.landmarkBuilt === 0, 'lots of LANDMARK_POI_TYPES are left to landmarks.js (' + fp.landmarkBuilt + ' built on ' + fp.landmarkLots + ' landmark lots)');
  h.log('footprints: ' + fp.buildings + ' buildings, ' + fp.samples + ' samples, ' + fp.landmarkLots + ' landmark lots skipped');

  // ---- colliders vs. visuals --------------------------------------------------------------------------
  const col = await h.evalG((G) => {
    const P = G.physics;
    const groups = P.GROUPS ? P.GROUPS.STATIC | P.GROUPS.TERRAIN : undefined;
    const out = { chunks: 0, colliders: 0, outside: [], outsideN: 0, onRoad: 0, down: 0, downOk: 0, side: 0, sideOk: 0, sideSkip: 0, fails: [] };
    const tested = new Set();
    G.chunks.forEachLoaded((ch) => {
      const d = ch.data && ch.data.buildings;
      if (!d || d.lod !== 0 || !d.bodies.length) return;
      out.chunks++;
      // every collider lies inside its own lot and off the streets
      for (const cd of d.colliders) {
        out.colliders++;
        const b = cd.b;
        if (!b || cd.hull) continue;
        const lot = b.lot;
        const c = Math.cos(lot.yaw);
        const s = Math.sin(lot.yaw);
        const cc = Math.cos(cd.yaw);
        const cs = Math.sin(cd.yaw);
        for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const ox = ax * cd.hx;
          const oz = az * cd.hz;
          const x = cd.x + ox * cc + oz * cs;
          const z = cd.z - ox * cs + oz * cc;
          const dx = x - lot.cx;
          const dz = z - lot.cz;
          const lx = dx * c - dz * s;
          const lz = dx * s + dz * c;
          if (Math.abs(lx) > lot.w / 2 + 0.05 || Math.abs(lz) > lot.d / 2 + 0.05) {
            out.outsideN++;
            if (out.outside.length < 5) out.outside.push(b.type + '#' + b.id + ' ' + lx.toFixed(2) + ',' + lz.toFixed(2) + ' lot ' + lot.w.toFixed(1) + 'x' + lot.d.toFixed(1));
            break;
          }
          if (cd.y - cd.hy < lot.y + 2.5 && G.roads.isOnRoad(x, z)) out.onRoad++;
        }
      }
      // raycasts against the tallest part of each building
      for (const b of G.buildings.inChunk(ch)) {
        if (tested.has(b.id) || out.down >= 80) continue;
        tested.add(b.id);
        const lot = b.lot;
        let q = null;
        for (const p of b.parts) if (p.kind !== 'spire' && p.kind !== 'crown' && p.kind !== 'skeleton' && (!q || p.y1 > q.y1)) q = p;
        if (!q || q.x1 - q.x0 < 3 || q.z1 - q.z0 < 3) continue;
        const c = Math.cos(lot.yaw);
        const s = Math.sin(lot.yaw);
        const W = (lx, lz) => ({ x: lot.cx + lx * c + lz * s, z: lot.cz - lx * s + lz * c });
        const mx = (q.x0 + q.x1) / 2;
        const mz = (q.z0 + q.z1) / 2;
        // straight down onto the roof
        const m = W(mx, mz);
        const top = lot.y + b.height;
        const hit = P.raycast({ x: m.x, y: top + 20, z: m.z }, { x: 0, y: -1, z: 0 }, 400, { groups });
        out.down++;
        const yLo = lot.y + q.y1 - 0.6;
        const yHi = top + 0.6;
        if (hit && hit.point.y >= yLo && hit.point.y <= yHi && hit.entity && hit.entity.building === b) out.downOk++;
        else if (out.fails.length < 8) out.fails.push('down ' + b.type + '#' + b.id + ' hit ' + (hit ? hit.point.y.toFixed(2) + ' ' + (hit.entity ? hit.entity.type : '-') : 'none') + ' want ' + yLo.toFixed(1) + '..' + yHi.toFixed(1));
        // horizontally at the front face, from 9 m out
        const y0 = Math.max(q.y0, 0);
        const ym = (y0 + q.y1) / 2;
        if (q.y1 - y0 < 5 || ym < 3) continue;
        const o = W(mx, q.z1 + 9);
        const hs = P.raycast({ x: o.x, y: lot.y + ym, z: o.z }, { x: -s, y: 0, z: -c }, 30, { groups });
        out.side++;
        if (hs && hs.entity && hs.entity.building !== b && hs.distance < 9 - 2.8) {
          out.side--;
          out.sideSkip++; // something else stands in front (street furniture, another lot)
        } else if (hs && hs.entity && hs.entity.building === b && hs.distance >= 9 - 2.8 && hs.distance <= 9 + 0.5) out.sideOk++;
        else if (out.fails.length < 8) out.fails.push('side ' + b.type + '#' + b.id + ' dist ' + (hs ? hs.distance.toFixed(2) + ' ' + (hs.entity ? hs.entity.type : '-') : 'none'));
      }
    });
    return out;
  });
  h.assert(col.chunks > 0 && col.colliders > 50, 'building colliders exist in the physics radius (' + col.colliders + ' in ' + col.chunks + ' chunks)');
  h.assert(col.outsideN === 0, 'every building collider lies inside its lot (' + col.outsideN + ': ' + col.outside.join('; ') + ')');
  h.assert(col.onRoad === 0, 'no building collider stands on a road (' + col.onRoad + ')');
  h.assert(col.down >= 10 && col.downOk / col.down >= 0.95, 'roof raycasts hit the roof of the same building (' + col.downOk + '/' + col.down + ': ' + col.fails.join('; ') + ')');
  h.assert(col.side >= 5 && col.sideOk / col.side >= 0.9, 'facade raycasts hit the front face (' + col.sideOk + '/' + col.side + ', skipped ' + col.sideSkip + ': ' + col.fails.join('; ') + ')');
  h.log('colliders: ' + col.colliders + ', roof rays ' + col.downOk + '/' + col.down + ', facade rays ' + col.sideOk + '/' + col.side);

  // ---- façades: a wall over 20 m wide that looks onto a street carries windows; plain walls only
  // where a neighbour stands against them (party walls; bld_detail `b.blank`) --------------------------
  const fac = await h.evalG((G) => {
    const W = G.world;
    const TYPES = new Set(['tower', 'hotel', 'office', 'zakkyo', 'apartment', 'shophouse', 'danchi']);
    const FACES = [[1, 0, 1], [2, 0, -1], [4, 1, 0], [8, -1, 0]];
    const out = { buildings: 0, wide: 0, street: 0, blank: [], zakkyo: 0, unrecorded: 0 };
    const seen = new Set();
    G.chunks.forEachLoaded((ch) => {
      const d = ch.data && ch.data.buildings;
      if (!d || d.lod !== 0) return;
      for (const b of G.buildings.inChunk(ch)) {
        if (seen.has(b.id) || !TYPES.has(b.type)) continue;
        seen.add(b.id);
        const lot = b.lot;
        const c = Math.cos(lot.yaw);
        const s = Math.sin(lot.yaw);
        const wx = (lx, lz) => lot.cx + lx * c + lz * s;
        const wz = (lx, lz) => lot.cz - lx * s + lz * c;
        out.buildings++;
        if (b.type === 'zakkyo') {
          out.zakkyo++;
          if (typeof b.blank !== 'number') out.unrecorded++;
        }
        for (const p of b.parts) {
          if (p.kind === 'core' || p.kind === 'crown' || p.kind === 'spire' || p.kind === 'skeleton') continue;
          if (p.y1 - Math.max(p.y0, 0) < 6) continue;
          for (const [bit, nx, nz] of FACES) {
            const width = nx ? p.z1 - p.z0 : p.x1 - p.x0;
            if (width < 20) continue;
            out.wide++;
            // does the face look onto a street? rays out of it at 3 points, 2..16 m, stopped by buildings
            let street = false;
            for (const f of [-0.3, 0, 0.3]) {
              const fx = nx ? (nx > 0 ? p.x1 : p.x0) : (p.x0 + p.x1) / 2 + f * width;
              const fz = nz ? (nz > 0 ? p.z1 : p.z0) : (p.z0 + p.z1) / 2 + f * width;
              for (let t = 2; t <= 16 && !street; t += 2) {
                const x = wx(fx + nx * t, fz + nz * t);
                const z = wz(fx + nx * t, fz + nz * t);
                const o = G.buildings.at(x, z);
                if (o && o !== b) break;
                if (G.roads.isOnRoad(x, z)) street = true;
              }
            }
            if (!street) continue;
            out.street++;
            const blank = p.fac < 0 || ((b.blank || 0) & bit) !== 0;
            if (blank && out.blank.length < 6) out.blank.push(b.type + '#' + b.id + ' face ' + bit + ' ' + width.toFixed(0) + ' m');
          }
        }
      }
    });
    return out;
  });
  h.log('façades ' + JSON.stringify(fac));
  h.assert(fac.unrecorded === 0, 'LOD0 zakkyo record their plain party faces (b.blank; ' + fac.unrecorded + ' of ' + fac.zakkyo + ' without)');
  h.assert(fac.street >= 10 && fac.blank.length === 0, 'street-facing walls over 20 m wide carry windows (' + fac.street + ' of ' + fac.wide + ' wide faces look onto a street; blank: ' + fac.blank.join('; ') + ')');

  // ---- roofs, at(), doors, parking ----------------------------------------------------------------------
  const misc = await h.evalG((G) => {
    const P = G.physics;
    const out = { roof: null, roofHit: null, atOk: false, doors: 0, doorsBad: 0, doorsInside: 0, poiDoors: 0, spots: 0, spotsBad: 0 };
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let t = 0; t < 40; t++) {
      const r = G.buildings.randomRoof({ x: G.player.pos.x, z: G.player.pos.z }, 250, rng);
      if (!r || !G.chunks.isReady(r.building.lot.cx, r.building.lot.cz)) continue;
      out.roof = { x: r.x, y: r.y, z: r.z, type: r.building.type };
      const hit = P.raycast({ x: r.x, y: r.y + 12, z: r.z }, { x: 0, y: -1, z: 0 }, 40, { groups: P.GROUPS ? P.GROUPS.STATIC : undefined });
      out.roofHit = hit ? hit.point.y : null;
      const a = G.buildings.at(r.x, r.z);
      out.atOk = !!a && a.id === r.building.id && Math.abs(a.roofY - r.building.roofY) < 0.01;
      break;
    }
    G.chunks.forEachLoaded((ch) => {
      for (const d of G.buildings.doors(ch)) {
        out.doors++;
        if (![d.x, d.y, d.z, d.yaw].every(Number.isFinite) || Math.abs(d.y - G.world.groundAt(d.x, d.z)) > 2.5) out.doorsBad++;
        if (G.buildings.at(d.x, d.z)) out.doorsInside++;
        if (d.poi) out.poiDoors++;
      }
      for (const sp of G.buildings.parkingSpots(ch)) {
        out.spots++;
        if (![sp.x, sp.y, sp.z, sp.yaw].every(Number.isFinite) || G.roads.isOnRoad(sp.x, sp.z)) out.spotsBad++;
      }
    });
    return out;
  });
  h.assert(misc.roof, 'randomRoof() found a flat roof near the player');
  h.assert(misc.roofHit !== null && Math.abs(misc.roofHit - misc.roof.y) < 0.4, 'randomRoof() point lies on a walkable roof collider (' + misc.roofHit + ' vs ' + (misc.roof && misc.roof.y.toFixed(2)) + ')');
  h.assert(misc.atOk, 'at(x, z) returns the roof\'s building with the same roofY');
  h.assert(misc.doors > 20 && misc.doorsBad === 0, 'doors are finite and at street level (' + misc.doorsBad + ' bad of ' + misc.doors + ')');
  h.assert(misc.doorsInside / misc.doors < 0.05, 'doors stand outside the footprints (' + misc.doorsInside + ' inside)');
  h.assert(misc.spotsBad === 0, 'parking bays are finite and off the roads (' + misc.spotsBad + ' of ' + misc.spots + ')');
  h.log('doors ' + misc.doors + ' (POI ' + misc.poiDoors + '), parking bays ' + misc.spots + ', roof ' + JSON.stringify(misc.roof));

  // ---- deterministic regeneration after unload / reload -------------------------------------------------
  const sigSrc = (G) => {
    const res = [];
    for (const [cx, cz] of [[32, 32], [31, 32], [32, 31], [31, 31]]) {
      const ch = G.chunks.get(cx, cz);
      const d = ch && ch.data && ch.data.buildings;
      if (!d) {
        res.push(null);
        continue;
      }
      let hsh = 0;
      let verts = 0;
      for (const m of d.meshes) {
        const a = m.geometry.getAttribute('position').array;
        verts += a.length / 3;
        for (let i = 0; i < a.length; i += 5) hsh = (hsh * 31 + Math.round(a[i] * 64)) % 1000000007;
      }
      res.push({ lod: d.lod, meshes: d.meshes.length, verts, hsh, colliders: d.colliders.length, doors: d.doors.length, panes: d.panes.length, spots: d.spots.length, ids: G.buildings.inChunk(cx, cz).map((b) => b.id + ':' + b.height.toFixed(2)).join(',') });
    }
    return res;
  };
  // the CPU copy of a chunk mesh is released once it is on the GPU (G.geomem): hold the copies for
  // this check and regenerate downtown once, so that both signatures hash real vertex data
  await h.evalG((G) => {
    G.geomem.hold(true);
    G.debug.teleport(2300, -2300);
  });
  await h.settle();
  await h.evalG((G) => G.debug.teleport(0, 0));
  await h.settle();
  const before = await h.evalG(sigSrc);
  await h.evalG((G) => G.debug.teleport(2300, -2300));
  await h.settle();
  const away = await h.evalG((G) => {
    const ch = G.chunks.get(32, 32);
    const d = ch && ch.data && ch.data.buildings;
    return { lod: d ? d.lod : -1, meshes: d ? d.meshes.length : 0, bodies: d ? d.bodies.length : 0 };
  });
  await h.evalG((G) => G.debug.teleport(0, 0));
  await h.settle();
  const after = await h.evalG(sigSrc);
  await h.evalG((G) => G.geomem.hold(false));
  h.assert(away.meshes === 0 && away.bodies === 0, 'far away, the downtown chunk dropped its LOD0 meshes and colliders (' + JSON.stringify(away) + ')');
  h.assert(before.some((s) => s && s.lod === 0 && s.meshes > 0), 'downtown chunks were LOD0 before the trip');
  h.assert(before.some((s) => s && s.verts > 1000 && s.hsh !== 0), 'the regeneration signature hashes real vertex data');
  h.assert(JSON.stringify(before) === JSON.stringify(after), 'downtown regenerates identically after unload / reload');

  // ---- breakable glass ----------------------------------------------------------------------------------------
  const glass = await h.evalG((G) => {
    const out = { panes: 0, broke: false, again: true, events: 0, broken: 0, persisted: false };
    let pane = null;
    G.chunks.forEachLoaded((ch) => {
      const list = G.buildings.glassPanes(ch);
      out.panes += list.length;
      if (!pane) for (const p of list) if (!p.broken) { pane = p; break; }
    });
    if (!pane) return out;
    const off = G.events.on('prop:break', () => out.events++);
    const b0 = G.buildings.stats().broken;
    out.broke = G.buildings.breakGlass(pane, { cause: 'smoke' });
    out.again = G.buildings.breakGlass(pane, { cause: 'smoke' });
    off();
    out.broken = G.buildings.stats().broken - b0;
    out.isBroken = pane.broken;
    return out;
  });
  h.assert(glass.panes > 0, 'shop windows are breakable glass panes (' + glass.panes + ')');
  h.assert(glass.broke && glass.isBroken && !glass.again, 'breakGlass() breaks a pane once (broke ' + glass.broke + ', again ' + glass.again + ')');
  h.assert(glass.events === 1 && glass.broken === 1, 'one prop:break event, broken count +1 (' + glass.events + ', ' + glass.broken + ')');

  // ---- memory plateau over teleports -------------------------------------------------------------------------
  const spots = [[2300, -2300], [-450, 0], [350, 100], [-300, -300], [0, 0]];
  const rounds = [];
  for (let r = 0; r < 3; r++) {
    for (const [x, z] of spots) {
      await h.evalG((G, a) => G.debug.teleport(a[0], a[1]), [x, z]);
      await h.settle();
      await h.advance(0.2);
    }
    rounds.push(await h.evalG((G) => {
      const s = G.debug.stats();
      const b = G.buildings.stats();
      return { geometries: s.geometries, textures: s.textures, heap: s.heapMB, meshes: b.meshes, colliders: s.colliders };
    }));
  }
  h.log('memory rounds ' + JSON.stringify(rounds));
  h.assert(rounds[2].geometries <= rounds[0].geometries * 1.1 + 25, 'geometry count plateaus over teleports (' + rounds.map((r) => r.geometries).join(' → ') + ')');
  h.assert(rounds[2].textures <= rounds[0].textures + 4, 'texture count plateaus over teleports (' + rounds.map((r) => r.textures).join(' → ') + ')');
  h.assert(rounds[2].meshes <= rounds[0].meshes + 6, 'building mesh count plateaus (' + rounds.map((r) => r.meshes).join(' → ') + ')');
  if (rounds[0].heap > 0) h.assert(rounds[2].heap <= rounds[0].heap + 60, 'JS heap plateaus over teleports (' + rounds.map((r) => r.heap).join(' → ') + ' MB)');

  // ---- downtown draw-call budget ------------------------------------------------------------------------------
  await h.evalG((G) => {
    G.debug.setTime(12);
    G.debug.teleport(0, 0);
  });
  await h.settle();
  const budget = await h.evalG(async (G) => {
    const res = [];
    const views = [
      [-4, 1.8, 95, -4, 16, -40],
      [-260, 220, 260, 20, 0, -20],
    ];
    let perChunkMax = 0;
    let lod0 = 0;
    let lod0Meshes = 0;
    G.chunks.forEachLoaded((ch) => {
      const d = ch.data && ch.data.buildings;
      if (!d || d.lod !== 0 || !d.meshes.length) return;
      lod0++;
      lod0Meshes += d.meshes.length;
      perChunkMax = Math.max(perChunkMax, d.meshes.length);
    });
    for (const v of views) {
      const gy = Math.max(0, G.world.groundAt(v[0], v[2]));
      G.debug.cam(v[0], v[1] + gy, v[2], v[3], v[4] + gy, v[5]);
      G.debug.advance(0.05);
      const all = G.debug.stats();
      const hidden = [];
      G.scene.traverse((o) => {
        if ((o.isMesh || o.isPoints) && o.visible && o.name && o.name.startsWith('buildings:')) {
          hidden.push(o);
          o.visible = false;
        }
      });
      G.debug.advance(0.05);
      const rest = G.debug.stats();
      for (const o of hidden) o.visible = true;
      res.push({ total: all.drawCalls, buildings: all.drawCalls - rest.drawCalls, tris: all.tris - rest.tris });
    }
    G.debug.camRelease();
    return { views: res, perChunkMax, lod0, avg: lod0 ? lod0Meshes / lod0 : 0 };
  });
  h.log('draw calls ' + JSON.stringify(budget));
  h.assert(budget.perChunkMax <= 8, 'LOD0 chunks merge by material (max ' + budget.perChunkMax + ', avg ' + budget.avg.toFixed(1) + ' meshes)');
  for (const v of budget.views) {
    h.assert(v.buildings <= 110, 'downtown building draw calls within budget (' + v.buildings + ' of ' + v.total + ')');
    h.assert(v.tris <= 450000, 'downtown building triangles within budget (' + v.tris + ')');
  }

  // ---- screenshots ----------------------------------------------------------------------------------------------
  await h.evalG((G) => {
    G.debug.setTime(13);
    const gy = Math.max(0, G.world.groundAt(-80, 104));
    G.debug.cam(-80, 1.7 + gy, 104, -40, 4 + gy, 96);
  });
  await h.advance(0.2);
  await h.shot('buildings-street');
  await h.evalG((G) => {
    G.debug.setTime(21.5);
    G.debug.cam(-300, 160, 300, 20, 0, -20);
  });
  await h.advance(0.2);
  await h.shot('buildings-night');
  await h.evalG((G) => {
    G.debug.camRelease();
    G.debug.setTime(12);
  });
};
