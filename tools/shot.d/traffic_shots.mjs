// Traffic screenshots: node tools/shot.d/traffic_shots.mjs <outDir> [build.html] [prefix]
// q=high, 13:00: downtown at street level (-76, 79) and from the air, a three-point turn at the
// nearest narrow dead end (3 frames), a police car with its siren overtaking a queue.
// ONLY=downtown|kturn|police limits the set. Lanes are found by query, never by id.
import fs from 'node:fs';
import path from 'node:path';
import { openGame, makeHelpers, formatProblem } from '../lib.mjs';

const outDir = path.resolve(process.argv[2] || 'dist/shots');
const file = process.argv[3] || undefined;
const prefix = process.argv[4] || 'traffic';
const only = process.env.ONLY || '';
fs.mkdirSync(outDir, { recursive: true });
const out = (n) => path.join(outDir, prefix + '_' + n + '.png');
const game = await openGame({ file, params: { test: 1, q: 'high' } });
const h = makeHelpers(game.page);
const log = (...a) => console.log(...a);

try {
  if (!only || only === 'downtown') {
    const info = await h.evalG((G) => {
      G.debug.seedRandom(7);
      G.debug.setTime(13);
      G.debug.teleport(-76, 79);
      G.debug.settle(20000);
      // eye level on the kerb of the nearest street, looking along it (held while traffic fills)
      const nl = G.roads.nearestLane(-76, 79, 60);
      const q = nl ? G.roads.lanePoint(nl.lane, Math.max(0, nl.s - 10)) : null;
      const e = q ? { x: q.x + q.dz * 2.5, y: q.y + 1.7, z: q.z - q.dx * 2.5, tx: q.x + q.dx * 60, ty: q.y + 1, tz: q.z + q.dz * 60 } : null;
      window.__eye = e;
      const place = () => e && G.debug.cam(e.x, e.y, e.z, e.tx, e.ty, e.tz);
      place();
      G.debug.advance(0.1);
      G.traffic.setDensity(1);
      G.traffic.setAmbient(true);
      if (G.transit && G.transit.setAmbient) G.transit.setAmbient(true);
      if (G.npcs && G.npcs.setAmbient) G.npcs.setAmbient(true);
      for (let i = 0; i < 30; i++) {
        G.debug.advance(1.9, { render: false });
        place();
        G.debug.advance(0.1);
      }
      const p = G.player.pos;
      let near = 0;
      let moving = 0;
      for (const v of G.traffic.list) {
        if (Math.hypot(v.pos.x - p.x, v.pos.z - p.z) > 150) continue;
        near++;
        if (Math.abs(v.speed) > 1) moving++;
      }
      return { near, moving, list: G.traffic.list.length, cap: G.traffic.cap, eye: !!window.__eye };
    });
    log('downtown street', JSON.stringify(info));
    // cars on screen (in the view frustum, within 200 m), sampled over 20 s at each view
    for (const view of ['street', 'aerial']) {
      const st = await h.evalG((G, view) => {
        // [in the view frustum, of those not hidden behind a building / terrain]
        const f = (G) => {
          const cam = G.camera;
          cam.updateMatrixWorld();
          let n = 0;
          let seen = 0;
          const P = G.physics;
          const opts = { groups: P.GROUPS.STATIC | P.GROUPS.TERRAIN };
          for (const v of G.traffic.list) {
            const d = cam.position.distanceTo(v.pos);
            if (d > 200) continue;
            const pv = v.pos.clone().project(cam);
            if (!(pv.z < 1 && Math.abs(pv.x) < 1 && Math.abs(pv.y) < 1)) continue;
            n++;
            const t = v.pos.clone();
            t.y += 1.2;
            const dir = t.sub(cam.position);
            const len = dir.length();
            dir.multiplyScalar(1 / len);
            if (!P.raycast(cam.position, dir, len - 3, opts)) seen++;
          }
          return [n, seen];
        };
        G.hud.setVisible(false);
        G.touch.setVisible(false);
        const e = window.__eye;
        const p = G.player.pos;
        const place = () => (view === 'street' && e ? G.debug.cam(e.x, e.y, e.z, e.tx, e.ty, e.tz) : G.debug.cam(p.x + 70, p.y + 75, p.z + 90, p.x - 10, p.y, p.z - 10));
        place();
        let sum = 0;
        let sumSeen = 0;
        for (let i = 0; i < 10; i++) {
          G.debug.advance(2, { render: false });
          place();
          G.debug.advance(0.05);
          const [n, s] = f(G);
          sum += n;
          sumSeen += s;
        }
        G.debug.advance(0.3);
        return { view, meanInFrustum: sum / 10, meanSeen: sumSeen / 10, now: f(G) };
      }, view);
      log('downtown ' + view, JSON.stringify(st));
      await h.shot(out('downtown_' + view));
    }
    await h.evalG((G) => {
      G.debug.camRelease();
      G.hud.setVisible(true);
      G.touch.setVisible(true);
      G.traffic.setAmbient(false);
      G.traffic.clear();
    });
  }

  if (!only || only === 'kturn') {
    const k = await h.evalG((G) => {
      const R = G.roads;
      const p = G.player;
      G.traffic.setAmbient(false);
      G.traffic.clear();
      G.debug.setTime(13);
      const sp = G.world.spawnPoint;
      let best = null;
      let bd = Infinity;
      for (const l of R.lanes) {
        if (!l || l.traffic === false || l.length < 45 || l.turns.length !== 1 || l.turns[0] !== 'uturn') continue;
        if (l.type !== 'street' && l.type !== 'arterial' && l.type !== 'rural') continue;
        const nl = R.lanes[l.next[0]];
        if (!nl) continue;
        const a = l.points[l.points.length - 1];
        const b = nl.points[0];
        if (Math.hypot(b.x - a.x, b.z - a.z) > 6) continue;
        const d = Math.hypot(a.x - sp.x, a.z - sp.z);
        if (d < bd) {
          bd = d;
          const q = l.points[l.points.length - 2];
          best = { lane: l.id, x: a.x, y: a.y, z: a.z, h: Math.atan2(a.x - q.x, a.z - q.z) };
        }
      }
      if (!best) return null;
      window.__kt = best;
      const sx = Math.sin(best.h);
      const sz = Math.cos(best.h);
      p.teleport(best.x - sx * 30 + sz * 14, NaN, best.z - sz * 30 - sx * 14, 0);
      G.debug.settle(15000);
      const lane = R.lanes[best.lane];
      const v = G.traffic.spawnAI('sedan', { lane, s: lane.length - 28, mode: 'cruise', keep: true, rail: false, occupants: false, color: 0xc0392b });
      window.__ktv = v;
      G.hud.setVisible(false);
      G.touch.setVisible(false);
      // looking down the street at the dead end from behind and above
      G.debug.cam(best.x - sx * 7 + sz * 13, best.y + 17, best.z - sz * 7 - sx * 13, best.x - sx * 4, best.y, best.z - sz * 4);
      return best;
    });
    log('kturn spot', JSON.stringify(k));
    if (k) {
      let shots = 0;
      let lastPhase = 0;
      for (let i = 0; i < 120 && shots < 3; i++) {
        const st = await h.evalG((G) => {
          G.debug.advance(0.25, { render: false });
          const d = window.__ktv.ai;
          return { phase: d.kturn ? d.kturn.phase : 0, back: d.cur.valid && !d.cur.onConn && d.cur.lane && d.cur.lane.id !== window.__kt.lane };
        });
        const take = (st.phase === 1 && lastPhase === 0) || (st.phase === 2 && lastPhase === 1) || (shots === 2 && (st.phase === 0 || st.back) && lastPhase >= 2);
        if (take) {
          // let the move develop a little before the frame
          await h.evalG((G) => G.debug.advance(0.8));
          shots++;
          await h.shot(out('kturn_' + shots));
          log('kturn frame', shots, JSON.stringify(st));
        }
        if (st.phase) lastPhase = st.phase;
        if (st.back && lastPhase >= 2 && shots < 3) {
          await h.evalG((G) => G.debug.advance(1));
          shots++;
          await h.shot(out('kturn_' + shots));
          log('kturn frame', shots, 'out');
        }
      }
    }
    await h.evalG((G) => {
      G.debug.camRelease();
      G.hud.setVisible(true);
      G.touch.setVisible(true);
      G.traffic.clear();
    });
  }

  if (!only || only === 'police') {
    const pinfo = await h.evalG((G) => {
      const R = G.roads;
      const p = G.player;
      G.traffic.setAmbient(false);
      G.traffic.clear();
      G.debug.setTime(13);
      G.debug.seedRandom(9);
      const sp = G.world.spawnPoint;
      let ds = null;
      for (let i = 0; i < 8 && !ds; i++) {
        const c = G.debug.findDriveSpot(sp.x + i * 300, sp.z - i * 200, { length: 220, maxTurn: 0.06, maxGrade: 0.05, types: ['street', 'arterial'] });
        if (c && !R.lanes[c.lane].segment.oneWay && R.lanes[c.lane].length - c.s > 220) ds = c;
      }
      if (!ds) return null;
      const lane = R.lanes[ds.lane];
      const fx = Math.sin(ds.yaw);
      const fz = Math.cos(ds.yaw);
      p.teleport(ds.x + fx * 60 + fz * 14, NaN, ds.z + fz * 60 - fx * 14, 0);
      G.debug.settle(15000);
      const q = [];
      // a slow queue: three cars nose to tail
      for (const [s, id] of [[70, 'truck'], [58, 'sedan'], [47, 'compact']]) q.push(G.traffic.spawnAI(id, { lane, s: ds.s + s, mode: 'cruise', keep: true, rail: false, speedFactor: 0.35, occupants: false }));
      const pol = G.traffic.spawnAI('police', { lane, s: ds.s + 12, mode: 'goto', dest: R.lanePoint(lane, ds.s + 215), keep: true, rail: false, siren: true, occupants: false });
      window.__pq = { q, pol, ds };
      G.hud.setVisible(false);
      G.touch.setVisible(false);
      return { lane: lane.id };
    });
    log('police spot', JSON.stringify(pinfo));
    if (pinfo) {
      let n = 0;
      let st = null;
      for (let i = 0; i < 240 && n < 3; i++) {
        st = await h.evalG((G) => {
          G.debug.advance(0.25, { render: false });
          const { q, pol, ds } = window.__pq;
          const fx = Math.sin(ds.yaw);
          const fz = Math.cos(ds.yaw);
          const al = (v) => (v.pos.x - ds.x) * fx + (v.pos.z - ds.z) * fz;
          const ap = al(pol);
          // camera: behind and above the police car, looking up the road
          G.debug.cam(pol.pos.x - fx * 14 - fz * 5, pol.pos.y + 9, pol.pos.z - fz * 14 + fx * 5, pol.pos.x + fx * 16, pol.pos.y, pol.pos.z + fz * 16);
          return { ap, a: q.map(al), lat: q.map((v) => +v.ai.latOff.toFixed(2)), pv: pol.speed, pol: pol.ai.describe() };
        });
        if ((n === 0 && st.ap > st.a[2] - 3) || (n === 1 && st.ap > st.a[1] - 1) || (n === 2 && st.ap > st.a[0] + 4)) {
          await h.evalG((G) => G.debug.advance(0.1));
          n++;
          await h.shot(out('police_overtake_' + n));
          log('police frame', n, JSON.stringify(st));
        }
      }
      log('police end', JSON.stringify(st));
    }
    await h.evalG((G) => {
      G.debug.camRelease();
      G.hud.setVisible(true);
      G.touch.setVisible(true);
      G.traffic.clear();
    });
  }
} catch (e) {
  log('ERR', e && e.stack ? e.stack : e);
}
for (const e of (await h.errors()).slice(0, 5)) log('GAME ERR', e.msg);
for (const p of game.problems.slice(0, 5)) log('PROBLEM', formatProblem(p).slice(0, 300));
await game.close();
