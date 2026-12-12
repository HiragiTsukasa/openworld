// MUGEN CITY — performance budget probe (stab-core).
//
//   node tools/shot.mjs --gc --q high --script tools/shot.d/stab_budget.mjs
//   node tools/shot.mjs --gc --q low  --script tools/shot.d/stab_budget.mjs
//   env: STAB_OUT=/abs/dir (screenshots + budget-<q>.json; default shots/stab), STAB_VIEWS=day,night,heli
//        (also: dnight = downtown at 22:00). Phone numbers: add --release --touch 1 --w 390 --h 844.
//
// Three views with ambient traffic / pedestrians on: downtown day (findDriveSpot(-20, 120) at
// 13:00, street level), neon night (findDriveSpot(774, 236) at 22:00) and a helicopter view 240 m
// over downtown. Per view: G.debug.stats() (draw calls, triangles, geometries, textures, bodies),
// performance.memory after a forced GC (`--gc`), the CPU-side bytes of every geometry / texture
// reachable from the scene (the biggest heap consumers) and module stats. Budgets (ARCHITECTURE
// §3.8 + stab-core): high ≤ 900k tris / 250 draws, low ≤ 400k tris / 100 draws.

import fs from 'node:fs';
import path from 'node:path';
import { SHOTS } from '../lib.mjs';

const BUDGET = { high: { tris: 900000, draws: 250 }, low: { tris: 400000, draws: 100 }, medium: { tris: 650000, draws: 170 }, ultra: { tris: 1400000, draws: 350 } };

export default async (page, h) => {
  const out = process.env.STAB_OUT || path.join(SHOTS, 'stab');
  fs.mkdirSync(out, { recursive: true });
  const want = String(process.env.STAB_VIEWS || 'day,night,heli').split(',');
  const q = await h.evalG((G) => G.quality.level);
  const rows = [];
  for (const view of want) {
    const setup = await h.evalG((G, view) => {
      G.debug.camRelease();
      const V = {
        day: { x: -20, z: 120, hour: 13 },
        night: { x: 774, z: 236, hour: 22 },
        dnight: { x: -20, z: 120, hour: 22 },
        heli: { x: -20, z: 120, hour: 13 },
      }[view];
      if (!V) return null;
      G.debug.setTime(V.hour);
      G.debug.setWeather('clear');
      const spot = G.debug.findDriveSpot(V.x, V.z, { length: 60 }) || { x: V.x, z: V.z, yaw: 0 };
      G.debug.teleport(spot.x, spot.z);
      G.player.teleport(spot.x, NaN, spot.z, spot.yaw || 0);
      if (G.cameraRig) {
        G.cameraRig.yaw = spot.yaw || 0;
        if (G.cameraRig.snap) G.cameraRig.snap();
      }
      // a lived-in city: ambient traffic and pedestrians as in a real session
      if (G.traffic) G.traffic.ambient = true;
      if (G.npcs) G.npcs.ambient = true;
      if (G.animals) G.animals.ambient = true;
      G.debug.settle(40000);
      return { x: Math.round(spot.x), z: Math.round(spot.z), yaw: spot.yaw || 0 };
    }, view);
    if (!setup) continue;
    // populate (traffic / npcs spawn over a few seconds), keep streaming settled
    for (let i = 0; i < 4; i++) {
      await h.advance(2, { render: false });
      await h.settle(20000);
    }
    if (view === 'heli') {
      await h.evalG((G, s) => {
        const gy = G.world.groundAt(s.x, s.z);
        const fx = Math.sin(s.yaw);
        const fz = Math.cos(s.yaw);
        G.debug.cam(s.x - fx * 160, gy + 240, s.z - fz * 160, s.x + fx * 120, gy, s.z + fz * 120);
      }, setup);
      await h.advance(0.5, { render: false });
      await h.settle(20000);
    }
    const file = await h.shot(path.join(out, 'budget_' + q + '_' + view + '.png'));
    const m = await h.evalG((G) => {
      // steady state: finish a sky environment refresh (capture + prefilter, 2 frames every 20 s,
      // ~23 small offscreen draws) that the first render after the sim jump starts
      if (G.renderer && typeof G.renderer.render === 'function') for (let i = 0; i < 3; i++) G.renderer.render(0);
      if (typeof window.gc === 'function') {
        window.gc();
        window.gc();
      }
      const s = G.debug.stats();
      const mem = performance.memory ? { used: Math.round(performance.memory.usedJSHeapSize / 1048576), total: Math.round(performance.memory.totalJSHeapSize / 1048576) } : null;
      // CPU-side bytes of geometries / textures reachable from the scene, by owner name
      const seenG = new Set();
      const seenT = new Set();
      let geoB = 0;
      let texB = 0;
      const byOwner = {};
      const ownerOf = (o) => {
        let p = o;
        for (let i = 0; i < 6 && p; i++, p = p.parent) if (p.parent === G.scene) return p.name || p.type;
        return o.name || o.type;
      };
      const texBytes = (t) => {
        const img = t && t.image;
        if (!img) return 0;
        if (img.data && img.data.byteLength) return img.data.byteLength;
        if (img.width && img.height) return img.width * img.height * 4 * (Array.isArray(img) ? img.length : 1);
        return 0;
      };
      G.scene.traverse((o) => {
        const g = o.geometry;
        if (g && !seenG.has(g)) {
          seenG.add(g);
          let b = 0;
          for (const k in g.attributes) {
            const a = g.attributes[k];
            if (a && a.array) b += a.array.byteLength;
          }
          if (g.index && g.index.array) b += g.index.array.byteLength;
          if (o.isInstancedMesh && o.instanceMatrix) b += o.instanceMatrix.array.byteLength;
          geoB += b;
          const k = ownerOf(o);
          byOwner[k] = (byOwner[k] || 0) + b;
        }
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const mt of mats) {
          for (const key of ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'metalnessMap', 'aoMap', 'alphaMap']) {
            const t = mt[key];
            if (t && !seenT.has(t)) {
              seenT.add(t);
              texB += texBytes(t);
            }
          }
        }
      });
      const top = Object.entries(byOwner).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => k + ':' + Math.round(v / 1048576) + 'MB');
      const sys = {};
      for (const name of ['buildings', 'props', 'vegetation', 'chunks', 'traffic', 'npcs', 'characters', 'terrain', 'roadmesh', 'landmarks']) {
        const x = G[name];
        if (!x || typeof x.stats !== 'function') continue;
        try {
          const st = x.stats();
          const flat = {};
          for (const k in st) if (typeof st[k] === 'number') flat[k] = Math.round(st[k] * 100) / 100;
          sys[name] = flat;
        } catch (_) {
          /* ignore */
        }
      }
      return {
        draws: s.drawCalls, tris: s.tris, geometries: s.geometries, textures: s.textures, programs: s.programs,
        bodies: s.bodies, npcs: s.npcs, vehicles: s.vehicles, chunks: s.chunks, heapMB: mem ? mem.used : s.heapMB, heapTotalMB: mem ? mem.total : null,
        sceneGeoMB: Math.round(geoB / 1048576), sceneTexMB: Math.round(texB / 1048576), sceneGeos: seenG.size, sceneTex: seenT.size, top,
        radii: Object.assign({}, G.chunks && G.chunks.radii), sys,
        // sun / moon shadow pass running (off deep into the night), road pool vertex slots / grows
        shadowPass: !!(G.sky && G.sky.sunLight && G.sky.sunLight.castShadow && G.sky.sunLight.shadow.autoUpdate),
        roadPools: (() => {
          const st = G.roadmesh && G.roadmesh.stats ? G.roadmesh.stats() : null;
          const r = { slots: 0, used: 0, grows: 0 };
          if (st && st.batches) for (const b of Object.values(st.batches)) { r.slots += b.maxVerts; r.used += b.verts; r.grows = Math.max(r.grows, b.grows); }
          return r;
        })(),
      };
    });
    // rendered cost per scene child: hide it, render, diff (draw calls include shadow passes)
    m.cost = await h.evalG((G) => {
      const R = G.renderer;
      if (!R || typeof R.render !== 'function' || typeof R.info !== 'function') return [];
      R.render(0);
      const base = Object.assign({}, R.info());
      const acc = {};
      for (const c of G.scene.children.slice()) {
        if (!c.visible) continue;
        c.visible = false;
        R.render(0);
        const i = R.info();
        c.visible = true;
        const k = c.name || c.type;
        const a = acc[k] || (acc[k] = { k, draws: 0, tris: 0 });
        a.draws += base.drawCalls - i.drawCalls;
        a.tris += base.tris - i.tris;
      }
      // shadow pass alone: freeze the shadow map for one render
      const sun = G.sky && G.sky.sunLight;
      if (sun && sun.castShadow && sun.shadow.autoUpdate) {
        sun.shadow.autoUpdate = false;
        sun.shadow.needsUpdate = false;
        R.render(0);
        const i = R.info();
        sun.shadow.autoUpdate = true;
        acc['(shadow pass)'] = { k: '(shadow pass)', draws: base.drawCalls - i.drawCalls, tris: base.tris - i.tris };
      }
      // inside the chunk groups: per mesh-name category (main + shadow pass)
      const chunks = G.scene.getObjectByName('chunks');
      if (chunks) {
        const cats = {};
        chunks.traverse((o) => {
          if (!o.isMesh || !o.visible) return;
          const k = 'chunks/' + String(o.name || (o.material && o.material.name) || o.type).split(/[:#@]/)[0];
          (cats[k] || (cats[k] = [])).push(o);
        });
        for (const k in cats) {
          for (const o of cats[k]) o.visible = false;
          R.render(0);
          const i = R.info();
          for (const o of cats[k]) o.visible = true;
          acc[k] = { k: k + '(' + cats[k].length + ')', draws: base.drawCalls - i.drawCalls, tris: base.tris - i.tris };
        }
        // the shadow-pass share of each category (and of the other scene children)
        if (sun && sun.castShadow && sun.shadow.autoUpdate) {
          const sh = (hide, show) => {
            sun.shadow.autoUpdate = false;
            sun.shadow.needsUpdate = false;
            R.render(0);
            const a = Object.assign({}, R.info());
            hide();
            R.render(0);
            const b = R.info();
            show();
            sun.shadow.autoUpdate = true;
            return { draws: a.drawCalls - b.drawCalls, tris: a.tris - b.tris };
          };
          const list = Object.keys(cats).map((k) => [k, cats[k]]);
          for (const c of G.scene.children) if (c.visible && c !== chunks) list.push([c.name || c.type, [c]]);
          const shadowOf = [];
          for (const [k, objs] of list) {
            const main = sh(() => { for (const o of objs) o.visible = false; }, () => { for (const o of objs) o.visible = true; });
            const tot = acc[k] || (() => {
              for (const o of objs) o.visible = false;
              R.render(0);
              const i = R.info();
              for (const o of objs) o.visible = true;
              return { draws: base.drawCalls - i.drawCalls, tris: base.tris - i.tris };
            })();
            const d = tot.draws - main.draws;
            const t = tot.tris - main.tris;
            if (d > 0 || t > 1000) shadowOf.push(k + ' ' + d + 'd/' + Math.round(t / 1000) + 'k');
          }
          acc['(shadow by cat: ' + shadowOf.join(', ') + ')'] = { k: '(shadow by cat: ' + shadowOf.join(', ') + ')', draws: 0, tris: 1e9 };
        }
      }
      R.render(0);
      return Object.values(acc).filter((a) => a.draws > 0 || a.tris > 1000).sort((x, y) => y.tris - x.tris)
        .slice(0, 24).map((a) => a.k + ' ' + a.draws + 'd/' + Math.round(a.tris / 1000) + 'k');
    });
    const b = BUDGET[q] || BUDGET.high;
    const row = Object.assign({ q, view, ok: m.tris <= b.tris && m.draws <= b.draws, file }, m);
    rows.push(row);
    console.log('BUDGET ' + q + ' ' + view + '  draws ' + m.draws + '/' + b.draws + '  tris ' + Math.round(m.tris / 1000) + 'k/' + Math.round(b.tris / 1000) + 'k  heap ' + m.heapMB + ' MB  sceneGeo ' + m.sceneGeoMB + ' MB  tex ' + m.sceneTexMB + ' MB  npcs ' + m.npcs + ' veh ' + m.vehicles + (row.ok ? '  OK' : '  OVER'));
    console.log('   top ' + m.top.join(' '));
    console.log('   shadowPass ' + m.shadowPass + '  roadPools ' + JSON.stringify(m.roadPools));
    console.log('   cost ' + m.cost.join(', '));
    await h.evalG((G) => G.debug.camRelease());
  }
  fs.writeFileSync(path.join(out, 'budget-' + q + '.json'), JSON.stringify(rows, null, 1));
};
