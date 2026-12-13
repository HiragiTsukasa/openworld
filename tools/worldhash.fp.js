// MUGEN CITY — world fingerprint (shared by Node and browser runs of tools/worldhash.mjs).
//
// `fingerprint(G, opts)` is SELF-CONTAINED (no imports, no closures over module scope) so the
// tool can inject its source text into a page. It reads the generated world only through the
// public API of G.world / G.roads and returns
//
//   { hashes: {section: {name: hex}}, keys: {collection: [key]}, counts: {...},
//     heights: Float64Array-like plain arrays for numeric comparison (grid64, pts, ptsXZ) }
//
// Hashing is canonical over VALUES, not representation: typed arrays and plain arrays of the
// same numbers hash the same, `{x, y, z}` objects are read through property access, references
// to other entities (node / segment / lane / lot / poi / district / sidewalk node / edge) hash as
// their id, keys starting with `_` are ignored. Per-collection hashes are stored per KEY so a
// difference names the field that changed.
//
// opts: { keys?: {collection: [key]}   key lists of a baseline (so getters / views that are not
//                                      enumerable any more are still read),
//         internal?: {...}             extra named arrays to hash (Node run: raw grids),
//         map?: boolean                hash the map image (needs a real canvas),
//         spots?: boolean              hash G.debug test spots (needs G.debug) }

export function fingerprint(G, opts) {
  opts = opts || {};
  const W = G.world;
  const R = G.roads;
  const f64 = new Float64Array(1);
  const u32 = new Uint32Array(f64.buffer);

  // ---- 2 × 32 bit running hash ----------------------------------------------------------------
  function H() {
    this.a = 0x811c9dc5 | 0;
    this.b = 0x1b873593 | 0;
    this.n = 0;
  }
  H.prototype.u = function (v) {
    v |= 0;
    let a = this.a;
    let b = this.b;
    a = Math.imul(a ^ v, 0x85ebca6b);
    a = (a << 13) | (a >>> 19);
    b = Math.imul(b ^ (v + 0x9e3779b9 + a), 0xc2b2ae35);
    b = (b << 17) | (b >>> 15);
    this.a = (a + b) | 0;
    this.b = (b ^ (a >>> 7)) | 0;
    this.n++;
  };
  H.prototype.num = function (v) {
    if (v !== v) {
      this.u(0x7ff80000);
      this.u(0);
      return;
    }
    f64[0] = v;
    this.u(u32[0]);
    this.u(u32[1]);
  };
  H.prototype.str = function (s) {
    this.u(s.length);
    for (let i = 0; i < s.length; i++) this.u(s.charCodeAt(i));
  };
  H.prototype.hex = function () {
    const x = (v) => ('00000000' + (v >>> 0).toString(16)).slice(-8);
    return x(this.a) + x(this.b) + ':' + this.n;
  };

  // ---- entity registry (references hash as ids) ------------------------------------------------
  const ent = new Map();
  function reg(list, code) {
    if (!list) return;
    for (let i = 0; i < list.length; i++) if (list[i] && typeof list[i] === 'object') ent.set(list[i], code);
  }
  const swg = R.sidewalkGraph || { nodes: [], edges: [] };
  reg(R.nodes, 1);
  reg(R.segments, 2);
  reg(R.lanes, 3);
  reg(W.lots, 4);
  reg(W.pois, 5);
  reg(W.districts, 6);
  reg(swg.nodes, 7);
  reg(swg.edges, 8);

  const stack = new Set();
  function val(h, v, depth) {
    if (v === null) return h.u(5);
    if (v === undefined) return h.u(6);
    const t = typeof v;
    if (t === 'number') {
      h.u(1);
      return h.num(v);
    }
    if (t === 'string') {
      h.u(2);
      return h.str(v);
    }
    if (t === 'boolean') return h.u(v ? 3 : 4);
    if (t === 'function') return h.u(10);
    if (t !== 'object') return h.u(12);
    if (depth > 0 && ent.has(v)) {
      h.u(8);
      h.u(ent.get(v));
      return val(h, v.id, 99);
    }
    if (stack.has(v) || depth > 14) return h.u(11);
    if (ArrayBuffer.isView(v) || Array.isArray(v)) {
      h.u(7);
      h.u(v.length);
      if (ArrayBuffer.isView(v)) {
        for (let i = 0; i < v.length; i++) {
          h.u(1);
          h.num(v[i]);
        }
        return undefined;
      }
      stack.add(v);
      for (let i = 0; i < v.length; i++) val(h, v[i], depth + 1);
      stack.delete(v);
      return undefined;
    }
    if (v instanceof Map) {
      h.u(13);
      const ks = Array.from(v.keys()).sort();
      stack.add(v);
      for (const k of ks) {
        val(h, k, depth + 1);
        val(h, v.get(k), depth + 1);
      }
      stack.delete(v);
      return undefined;
    }
    if (v instanceof Set) {
      h.u(14);
      stack.add(v);
      for (const k of Array.from(v.values())) val(h, k, depth + 1);
      stack.delete(v);
      return undefined;
    }
    // array-like views (length + index access) hash like arrays
    if (typeof v.length === 'number' && v.length >= 0 && typeof v.at === 'function') {
      h.u(7);
      h.u(v.length);
      stack.add(v);
      for (let i = 0; i < v.length; i++) val(h, v.at(i), depth + 1);
      stack.delete(v);
      return undefined;
    }
    h.u(9);
    const ks = Object.keys(v).filter((k) => k[0] !== '_').sort();
    stack.add(v);
    for (let i = 0; i < ks.length; i++) {
      const x = v[ks[i]];
      if (typeof x === 'function') continue;
      h.str(ks[i]);
      val(h, x, depth + 1);
    }
    stack.delete(v);
    return undefined;
  }
  function one(v) {
    const h = new H();
    val(h, v, 1);
    return h.hex();
  }

  const out = { hashes: {}, keys: {}, counts: {}, heights: {} };

  /** per-key hashes of a collection of entities */
  function collection(name, list) {
    list = list || [];
    let keys = opts.keys && opts.keys[name];
    if (!keys) {
      const set = new Set();
      for (let i = 0; i < list.length; i++) for (const k of Object.keys(list[i])) if (k[0] !== '_' && typeof list[i][k] !== 'function') set.add(k);
      keys = Array.from(set).sort();
    }
    out.keys[name] = keys;
    out.counts[name] = list.length;
    const sec = {};
    for (const k of keys) {
      const h = new H();
      for (let i = 0; i < list.length; i++) val(h, list[i][k], 1);
      sec[k] = h.hex();
    }
    out.hashes[name] = sec;
  }

  // ---- roads -----------------------------------------------------------------------------------
  collection('nodes', R.nodes);
  collection('segments', R.segments);
  collection('lanes', R.lanes);
  collection('swNodes', swg.nodes);
  collection('swEdges', swg.edges);
  collection('bridges', R.bridges);
  collection('interchanges', R.interchanges);
  {
    const st = Object.assign({}, R.stats || {});
    delete st.ms;
    const ih = new H();
    const ints = R.intersections || [];
    for (let i = 0; i < ints.length; i++) ih.u(ints[i].id);
    out.hashes.roadsMisc = { stats: one(st), intersections: ih.hex(), types: one(R.types), curb: one(R.curbHeight) };
    out.counts.intersections = ints.length;
    let lp = 0;
    for (let i = 0; i < R.lanes.length; i++) lp += R.lanes[i].points.length;
    out.counts.lanePoints = lp;
  }

  // ---- world tables ----------------------------------------------------------------------------
  collection('lots', W.lots);
  collection('pois', W.pois);
  collection('districts', W.districts);
  collection('waterBodies', W.waterBodies);
  out.hashes.worldMisc = {
    sites: one(W.sites),
    spawnPoint: one(W.spawnPoint),
    islandBox: one(W.islandBox),
    stats: one(Object.assign({}, W.stats || {}, { ms: 0 })),
    heightStep: one(W.heightStep),
    mapScale: one(W.mapScale),
  };

  // ---- per-chunk indices -----------------------------------------------------------------------
  {
    const hl = new H();
    const hp = new H();
    let nl = 0;
    let np = 0;
    for (let cx = 0; cx < 64; cx++) {
      for (let cz = 0; cz < 64; cz++) {
        const l = W.lotsInChunk(cx, cz) || [];
        hl.u(l.length);
        for (let i = 0; i < l.length; i++) hl.u(l[i].id);
        nl += l.length;
        const p = R.parkingSpots(cx, cz) || [];
        hp.u(p.length);
        for (let i = 0; i < p.length; i++) val(hp, p[i], 1);
        np += p.length;
      }
    }
    out.hashes.chunks = { lotsInChunk: hl.hex(), parkingSpots: hp.hex() };
    out.counts.lotsInChunk = nl;
    out.counts.parkingSpots = np;
  }

  // ---- heights: 64 m grid over the whole world (direct evaluation, lattice points) --------------
  const HALF = W.size / 2;
  {
    const n = Math.round(W.size / 64) + 1;
    const g = new Array(n * n);
    const h = new H();
    const hb = new H();
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const x = -HALF + ix * 64;
        const z = -HALF + iz * 64;
        const y = W.sampleHeight(x, z);
        g[iz * n + ix] = y;
        h.num(y);
        hb.num(W.baseHeightAt(x, z));
      }
    }
    out.heights.grid64 = g;
    out.hashes.heights = { grid64: h.hex(), base64: hb.hex() };
  }

  // ---- seeded sample points --------------------------------------------------------------------
  let seed = 0x1234abcd;
  function rnd() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const P = [];
  const box = W.islandBox || { x0: -6200, z0: -6700, x1: 5400, z1: 2950 };
  for (let i = 0; i < 1300; i++) P.push(box.x0 - 300 + rnd() * (box.x1 - box.x0 + 600), box.z0 - 300 + rnd() * (box.z1 - box.z0 + 600));
  for (let i = 0; i < 200; i++) P.push((rnd() * 2 - 1) * HALF, (rnd() * 2 - 1) * HALF);
  for (let i = 0; i < 1000; i++) P.push(450 + (rnd() * 2 - 1) * 2200, 600 + (rnd() * 2 - 1) * 1900);
  const segs = R.segments;
  for (let i = 0; i < 2000 && segs.length; i++) {
    const s = segs[Math.floor(rnd() * segs.length)];
    const pts = s.points;
    const k = Math.floor(rnd() * (pts.length - 1));
    const t = rnd();
    const a = pts[k];
    const b = pts[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    const lat = (rnd() * 2 - 1) * ((s.half || 4) + 14);
    P.push(a.x + dx * t + (-dz / l) * lat, a.z + dz * t + (dx / l) * lat);
  }
  const lots = W.lots || [];
  for (let i = 0; i < 500 && lots.length; i++) {
    const l = lots[Math.floor(rnd() * lots.length)];
    P.push(l.cx + (rnd() * 2 - 1) * (l.w * 0.5 + 6), l.cz + (rnd() * 2 - 1) * (l.d * 0.5 + 6));
  }
  {
    const np = P.length / 2;
    const names = ['heightAt', 'groundAt', 'baseHeightAt', 'sampleHeight', 'coastDistance', 'waterLevelAt'];
    const hs = {};
    for (const nm of names) hs[nm] = new H();
    const hq = { normalAt: new H(), isWater: new H(), biomeAt: new H(), surfaceAt: new H(), districtAt: new H(), finalFlatten: new H(), isOnRoad: new H(), roadInfoAt: new H(), corridorAt: new H(), nearestLane: new H(), nearestSegment: new H(), nearestSidewalk: new H(), poisNear: new H() };
    const hv = new Array(np);
    const nrm = { x: 0, y: 0, z: 0 };
    const corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false };
    for (let i = 0; i < np; i++) {
      const x = P[i * 2];
      const z = P[i * 2 + 1];
      for (const nm of names) hs[nm].num(W[nm](x, z));
      hv[i] = W.heightAt(x, z);
      const n = W.normalAt(x, z, nrm);
      hq.normalAt.num(n.x);
      hq.normalAt.num(n.y);
      hq.normalAt.num(n.z);
      hq.isWater.u(W.isWater(x, z) ? 1 : 0);
      hq.biomeAt.str(String(W.biomeAt(x, z)));
      hq.surfaceAt.str(String(W.surfaceAt(x, z)));
      const d = W.districtAt(x, z);
      hq.districtAt.str(d ? String(d.id) : '-');
      if (W.finalFlatten) hq.finalFlatten.num(W.finalFlatten(x, z, W.baseHeightAt(x, z)));
      hq.isOnRoad.u(R.isOnRoad(x, z) ? 1 : 0);
      const ri = R.roadInfoAt(x, z);
      if (ri) {
        hq.roadInfoAt.u(ri.segment ? ri.segment.id : -1);
        hq.roadInfoAt.str(String(ri.type));
        hq.roadInfoAt.num(ri.lateral);
      } else hq.roadInfoAt.u(-7);
      if (R.corridorAt) {
        const c = R.corridorAt(x, z, corr);
        if (c) {
          hq.corridorAt.u(c.kind | 0);
          hq.corridorAt.u(c.segment ? c.segment.id : -1);
          hq.corridorAt.u(c.node ? c.node.id : -1);
          hq.corridorAt.num(c.lateral);
          hq.corridorAt.num(c.y);
        } else hq.corridorAt.u(-7);
      }
      if (i % 4 === 0) {
        const nl = R.nearestLane(x, z, 60);
        if (nl) {
          hq.nearestLane.u(nl.lane.id);
          hq.nearestLane.num(nl.s);
          hq.nearestLane.num(nl.dist);
          hq.nearestLane.num(nl.y);
        } else hq.nearestLane.u(-7);
        const ns = R.nearestSegment(x, z, 80);
        if (ns) {
          hq.nearestSegment.u(ns.segment.id);
          hq.nearestSegment.num(ns.t);
          hq.nearestSegment.num(ns.dist);
          hq.nearestSegment.num(ns.y);
        } else hq.nearestSegment.u(-7);
        const sw = R.nearestSidewalk(x, z, 40);
        if (sw) {
          hq.nearestSidewalk.u(sw.edge.id);
          hq.nearestSidewalk.num(sw.t);
          hq.nearestSidewalk.num(sw.y);
        } else hq.nearestSidewalk.u(-7);
        const pn = W.poisNear(x, z, 150) || [];
        hq.poisNear.u(pn.length);
        const ids = [];
        for (let k = 0; k < pn.length; k++) ids.push(String(pn[k].id));
        ids.sort();
        for (let k = 0; k < ids.length; k++) hq.poisNear.str(ids[k]);
      }
    }
    out.heights.pts = hv;
    out.heights.ptsXZ = P;
    out.counts.points = np;
    const sec = {};
    for (const nm of names) sec[nm] = hs[nm].hex();
    for (const nm of Object.keys(hq)) sec[nm] = hq[nm].hex();
    out.hashes.points = sec;
  }

  // ---- full lattice tiles of a few chunks (every vertex of the 4 m lattice) ----------------------
  {
    const spots = [[0, 0], [450, 600], [2650, -250], [4000, 1420], [-700, -2970], [-2300, -2150], [-1480, -5760], [1500, -2620], [-4000, 900], [3200, -2600], [1500, 6000], [300, 2450]];
    const h = new H();
    for (const s of spots) {
      const cx = Math.floor((s[0] + HALF) / 256);
      const cz = Math.floor((s[1] + HALF) / 256);
      const t = W.heightTile(cx, cz);
      h.u(t.length);
      for (let i = 0; i < t.length; i++) h.num(t[i]);
    }
    out.hashes.heights.tiles = h.hex();
  }

  // ---- routing ---------------------------------------------------------------------------------
  {
    const hf = new H();
    const hw = new H();
    const sp = W.spawnPoint;
    for (let i = 0; i < 24; i++) {
      const ax = i < 6 ? sp.x : 450 + (rnd() * 2 - 1) * 2600;
      const az = i < 6 ? sp.z : 600 + (rnd() * 2 - 1) * 2200;
      const bx = i % 3 === 0 ? box.x0 + rnd() * (box.x1 - box.x0) : 450 + (rnd() * 2 - 1) * 2600;
      const bz = i % 3 === 0 ? box.z0 + rnd() * (box.z1 - box.z0) : 600 + (rnd() * 2 - 1) * 2200;
      const p = R.findPath(ax, az, bx, bz);
      if (p) {
        hf.num(p.length);
        hf.u(p.lanes ? p.lanes.length : -1);
        if (p.lanes) for (let k = 0; k < p.lanes.length; k++) hf.u(p.lanes[k].id);
        hf.u(p.points.length);
        for (let k = 0; k < p.points.length; k++) {
          hf.num(p.points[k].x);
          hf.num(p.points[k].y);
          hf.num(p.points[k].z);
        }
      } else hf.u(-7);
      if (i < 12) {
        const w = R.walkPath(ax, az, ax + (rnd() * 2 - 1) * 500, az + (rnd() * 2 - 1) * 500);
        if (w && w.points) {
          hw.num(w.length || 0);
          hw.u(w.points.length);
          for (let k = 0; k < w.points.length; k++) {
            hw.num(w.points[k].x);
            hw.num(w.points[k].y);
            hw.num(w.points[k].z);
          }
        } else hw.u(-7);
      }
    }
    out.hashes.routing = { findPath: hf.hex(), walkPath: hw.hex() };
  }

  // ---- lane sampling helpers --------------------------------------------------------------------
  {
    const h = new H();
    const o = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    for (let i = 0; i < R.lanes.length; i += 7) {
      const l = R.lanes[i];
      R.lanePoint(l, l.length * 0.37, o);
      h.num(o.x);
      h.num(o.y);
      h.num(o.z);
      h.num(o.dx);
      h.num(o.dz);
    }
    const e = swg.edges;
    const h2 = new H();
    for (let i = 0; i < e.length; i += 11) {
      R.sidewalkPoint(e[i], e[i].length * 0.61, o);
      h2.num(o.x);
      h2.num(o.y);
      h2.num(o.z);
    }
    out.hashes.routing.lanePoint = h.hex();
    out.hashes.routing.sidewalkPoint = h2.hex();
  }

  // ---- extras ----------------------------------------------------------------------------------
  if (opts.internal) {
    const sec = {};
    for (const k of Object.keys(opts.internal)) sec[k] = one(opts.internal[k]);
    out.hashes.internal = sec;
  }
  if (opts.map) {
    const sec = {};
    try {
      const c = W.mapImage;
      sec.size = c.width + 'x' + c.height;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const h = new H();
      for (let i = 0; i < d.length; i += 4) h.u(d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24));
      sec.pixels = h.hex();
      sec.layers = c.mgLayers ? c.mgLayers().join(',') : '';
      if (c.mgTile) {
        const t = c.mgTile(-512, -512, 1024, 256);
        if (t && t.data) {
          const ht = new H();
          for (let i = 0; i < t.data.length; i += 4) ht.u(t.data[i] | (t.data[i + 1] << 8) | (t.data[i + 2] << 16) | (t.data[i + 3] << 24));
          sec.tile = ht.hex();
        } else sec.tile = String(t && typeof t);
      }
      const a = W.worldToMap(123, -456);
      const b = W.mapToWorld(0.25, 0.75);
      sec.xform = one([a, b]);
    } catch (err) {
      sec.error = String(err && err.message);
    }
    out.hashes.map = sec;
  }
  if (opts.spots && G.debug) {
    const sec = {};
    const D = G.debug;
    const tries = {
      findDriveSpot: [[0, 0, {}], [450, 600, { length: 120 }], [-1480, -5760, {}], [3200, -2600, { types: ['rural'] }]],
      findOpenGround: [[0, 0, {}], [3200, -2600, { radius: 20 }]],
      findSeaSpot: [[0, 2900, {}], [2650, -250, {}]],
      findShore: [[300, 2450, {}], [-1480, -5760, {}]],
      findClearSpot: [[0, 0, {}], [450, 600, {}]],
    };
    for (const nm of Object.keys(tries)) {
      if (typeof D[nm] !== 'function') continue;
      const h = new H();
      for (const args of tries[nm]) {
        let r;
        try {
          r = D[nm].apply(D, args);
        } catch (err) {
          r = 'ERR ' + (err && err.message);
        }
        // (findSeaSpot.minDepth comes from approxHeightAt, which depends on the tiles cached at
        // the time — not a property of the world)
        if (r && typeof r === 'object' && nm === 'findSeaSpot') r = { x: r.x, z: r.z, depth: r.depth };
        val(h, r, 1);
      }
      sec[nm] = h.hex();
    }
    out.hashes.spots = sec;
  }
  return out;
}
