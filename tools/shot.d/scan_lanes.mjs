// Whole-island scan: static / prop colliders intruding on traffic lanes or sidewalks.
//
//   node tools/shot.mjs --script tools/shot.d/scan_lanes.mjs
//   env: SCAN_OUT=<file.json> (default shots/scan_lanes.json), SCAN_LIMIT=<chunks>,
//        SCAN_ONLY="x0,z0,x1,z1" (world box)
//
// Loads every chunk that holds a lane or sidewalk sample (physics ring), sphere-tests each
// sample against STATIC | PROP colliders and prints the hits aggregated per entity type.
import fs from 'node:fs';
import path from 'node:path';
const OUT = path.resolve(process.env.SCAN_OUT || 'shots/scan_lanes.json');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const LIMIT = Number(process.env.SCAN_LIMIT || 1e9);
const ONLY = process.env.SCAN_ONLY || ''; // "x0,z0,x1,z1"
export default async (page, h) => {
  // build the work list
  const list = await h.evalG((G, a) => {
    const R = G.roads;
    const key = (x, z) => Math.floor((x + 8192) / 256) * 64 + Math.floor((z + 8192) / 256);
    const lanesBy = new Map();
    const p = {};
    const box = a.only ? a.only.split(',').map(Number) : null;
    for (const lane of R.lanes) {
      if (lane.traffic === false) continue;
      for (let s = 1; s < lane.length - 1; s += 3) {
        R.lanePoint(lane, s, p);
        if (box && (p.x < box[0] || p.z < box[1] || p.x > box[2] || p.z > box[3])) continue;
        const k = key(p.x, p.z);
        let arr = lanesBy.get(k);
        if (!arr) lanesBy.set(k, (arr = []));
        arr.push(p.x, p.y, p.z, lane.id);
      }
    }
    G.__scanLanes = lanesBy;
    const sw = new Map();
    const g = R.sidewalkGraph;
    for (const e of g.edges) {
      if (e.type !== 'sidewalk') continue;
      for (let s = 0.5; s < e.length; s += 2) {
        const q = R.sidewalkPoint(e, s);
        if (!q) continue;
        if (box && (q.x < box[0] || q.z < box[1] || q.x > box[2] || q.z > box[3])) continue;
        const k = key(q.x, q.z);
        let arr = sw.get(k);
        if (!arr) sw.set(k, (arr = []));
        arr.push(q.x, q.y, q.z, e.id === undefined ? -1 : e.id);
      }
    }
    G.__scanSw = sw;
    // chunks that have lots (city / towns)
    const ks = new Set();
    for (const l of G.world.lots) ks.add(key(l.cx, l.cz));
    const keys = [...ks].filter((k) => lanesBy.has(k) || sw.has(k));
    keys.sort((a, b) => (Math.floor(a / 64) - Math.floor(b / 64)) || ((Math.floor(a / 64) % 2 ? -1 : 1) * ((a % 64) - (b % 64))));
    return keys;
  }, { only: ONLY });
  console.log('chunks to scan', list.length);
  const hits = [];
  const t0 = Date.now();
  let n = 0;
  let skipped = 0;
  for (const k of list) {
    if (n++ >= LIMIT) break;
    const res = await h.evalG((G, k) => {
      const cx = Math.floor(k / 64), cz = k % 64;
      const x = cx * 256 - 8192 + 128, z = cz * 256 - 8192 + 128;
      G.debug.teleport(x, z);
      const c = G.chunks.get(cx, cz);
      if (!c || !c.physics) return { k, skipped: true };
      const out = [];
      const P = G.physics;
      const GR = P.GROUPS;
      const name = (col, ent) => {
        if (!ent) return 'none';
        let s = ent.type + ':' + (ent.name || ent.kind || '');
        if (ent.building) s += '|' + ent.building.type + '|lot' + ent.building.lot.id + '|' + ent.building.lot.zone;
        if (ent.landmark) s += '|lm:' + ent.landmark;
        return s;
      };
      const seen = new Set();
      const L = G.__scanLanes.get(k) || [];
      for (let i = 0; i < L.length; i += 4) {
        P.overlapSphere({ x: L[i], y: L[i + 1] + 1.0, z: L[i + 2] }, 0.8, (col, ent) => {
          const h = col.handle;
          if (seen.has('l' + h)) return;
          seen.add('l' + h);
          const t = col.translation();
          out.push({ on: 'lane', lane: L[i + 3], x: +L[i].toFixed(1), z: +L[i + 2].toFixed(1), what: name(col, ent), c: [+t.x.toFixed(1), +t.y.toFixed(1), +t.z.toFixed(1)] });
        }, { groups: GR.STATIC });
      }
      const S = G.__scanSw.get(k) || [];
      for (let i = 0; i < S.length; i += 4) {
        P.overlapSphere({ x: S[i], y: S[i + 1] + 1.1, z: S[i + 2] }, 0.3, (col, ent) => {
          const h = col.handle;
          if (seen.has('s' + h)) return;
          seen.add('s' + h);
          const t = col.translation();
          out.push({ on: 'sw', x: +S[i].toFixed(1), z: +S[i + 2].toFixed(1), what: name(col, ent), c: [+t.x.toFixed(1), +t.y.toFixed(1), +t.z.toFixed(1)] });
        }, { groups: GR.STATIC });
      }
      return { k, out };
    }, k);
    if (res.skipped) skipped++;
    if (res.out) for (const o of res.out) hits.push(o);
    if (n % 25 === 0) {
      console.log(n, "/", list.length, "hits", hits.length, "skipped", skipped, ((Date.now() - t0) / 1000).toFixed(0) + ' s');
      fs.writeFileSync(OUT, JSON.stringify(hits));
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(hits));
  const agg = {};
  for (const o of hits) {
    const key = o.on + ' ' + o.what.split('|').slice(0, 2).join('|');
    agg[key] = (agg[key] || 0) + 1;
  }
  console.log(JSON.stringify(agg, null, 1));
};
