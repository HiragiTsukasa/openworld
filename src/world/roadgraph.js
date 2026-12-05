// MUGEN CITY — planar road graph builder (pure helper of roadnet.js / roadplan.js).
//
// Roads are inserted as polylines in priority order (expressways, arterials, rural roads, city
// streets, alleys, tracks). Every insert keeps the graph planar:
//   * the ends snap to nearby nodes / edges (T-junctions),
//   * crossings split both polylines into proper intersection nodes (or, for grade-separated
//     roads — expressways, runways — are recorded as over / under passes instead),
//   * parts that would run closely parallel to an existing road (near duplicates) or cross it
//     at a shallow angle are dropped before inserting.
// Edges are {id, a, b, pts: [{x, z}], attrs, alive}; nodes {id, x, z, edges: [edgeId], keep}.

import { GridHash } from './geo2d.js';

const _c = { t: 0, x: 0, z: 0, d2: 0 };
const _hit = { edge: null, k: 0, t: 0, x: 0, z: 0, d: 0 };

function closest(px, pz, ax, az, bx, bz, out) {
  const ex = bx - ax;
  const ez = bz - az;
  const l2 = ex * ex + ez * ez;
  let t = l2 > 1e-12 ? ((px - ax) * ex + (pz - az) * ez) / l2 : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  out.t = t;
  out.x = ax + ex * t;
  out.z = az + ez * t;
  out.d2 = (px - out.x) * (px - out.x) + (pz - out.z) * (pz - out.z);
  return out;
}

/** segment intersection p0p1 × q0q1 → [t, u] params or null (proper crossings incl. touching) */
function segX(p0x, p0z, p1x, p1z, q0x, q0z, q1x, q1z) {
  const rx = p1x - p0x;
  const rz = p1z - p0z;
  const sx = q1x - q0x;
  const sz = q1z - q0z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qpx = q0x - p0x;
  const qpz = q0z - p0z;
  const t = (qpx * sz - qpz * sx) / den;
  const u = (qpx * rz - qpz * rx) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return [t, u];
}

export function polyLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return l;
}

/** resample a polyline every ≤ step metres (keeps the original vertices) */
export function densify(pts, step) {
  const out = [{ x: pts[0].x, z: pts[0].z }];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(l / step - 1e-6));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

/** uniform resample by arc length (step metres, end point kept) */
export function resample(pts, step) {
  const L = polyLength(pts);
  if (L < 1e-6) return [{ x: pts[0].x, z: pts[0].z }, { x: pts[pts.length - 1].x, z: pts[pts.length - 1].z }];
  const n = Math.max(1, Math.round(L / step));
  const out = [{ x: pts[0].x, z: pts[0].z }];
  let i = 1;
  let acc = 0;
  let segStart = 0;
  for (let k = 1; k < n; k++) {
    const s = (L * k) / n;
    while (i < pts.length) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      if (segStart + l >= s) {
        const t = l > 1e-9 ? (s - segStart) / l : 0;
        out.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t });
        break;
      }
      segStart += l;
      i++;
    }
  }
  acc = 0;
  out.push({ x: pts[pts.length - 1].x, z: pts[pts.length - 1].z });
  return out;
}

/** Chaikin corner cutting (open polyline, ends kept) */
export function chaikin(pts, iterations) {
  let cur = pts;
  for (let it = 0; it < iterations; it++) {
    if (cur.length < 3) return cur;
    const out = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    out.push(cur[cur.length - 1]);
    // the first / last cut points next to the kept ends are redundant
    out.splice(1, 1);
    out.splice(out.length - 2, 1);
    cur = out;
  }
  return cur;
}

/** Ramer–Douglas–Peucker simplification */
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [i0, i1] = stack.pop();
    let best = -1;
    let bd = t2;
    const a = pts[i0];
    const b = pts[i1];
    for (let i = i0 + 1; i < i1; i++) {
      closest(pts[i].x, pts[i].z, a.x, a.z, b.x, b.z, _c);
      if (_c.d2 > bd) {
        bd = _c.d2;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

/** canJoin(a, b) → roads of these attrs may meet at grade (share a node) */
export function canJoin(a, b) {
  if (!!a.gradeSep !== !!b.gradeSep) return !!(a.joinable || b.joinable);
  if (!!a.exclusive !== !!b.exclusive) return false;
  return true;
}

export class RoadGraph {
  constructor() {
    this.nodes = [];
    this.edges = [];
    this.hash = new GridHash(48);
    this.nodeHash = new GridHash(48);
    /** grade-separated crossings: {x, z, over: edgeAttrs, under: edgeAttrs, upper: 'a'|'b'} */
    this.crossings = [];
    this.stats = { inserted: 0, blocked: 0, splits: 0 };
  }

  node(x, z) {
    const n = { id: this.nodes.length, x, z, edges: [], keep: false, alive: true };
    this.nodes.push(n);
    this.nodeHash.insert(x, z, x, z, n);
    return n;
  }

  nearNode(x, z, r) {
    let best = null;
    let bd = r * r;
    this.nodeHash.forBox(x - r, z - r, x + r, z + r, (b) => {
      for (let i = 0; i < b.length; i++) {
        const n = b[i];
        if (!n.alive || n.edges.length === 0) continue;
        const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
        if (d < bd) {
          bd = d;
          best = n;
        }
      }
    });
    return best;
  }

  addEdge(a, b, pts, attrs) {
    if (a === b) return null;
    pts[0] = { x: a.x, z: a.z };
    pts[pts.length - 1] = { x: b.x, z: b.z };
    const e = { id: this.edges.length, a, b, pts, attrs, alive: true, len: polyLength(pts) };
    this.edges.push(e);
    a.edges.push(e.id);
    b.edges.push(e.id);
    for (let k = 0; k < pts.length - 1; k++) {
      const p = pts[k];
      const q = pts[k + 1];
      this.hash.insert(Math.min(p.x, q.x), Math.min(p.z, q.z), Math.max(p.x, q.x), Math.max(p.z, q.z), { e, k });
    }
    return e;
  }

  removeEdge(e) {
    if (!e.alive) return;
    e.alive = false;
    const ra = e.a.edges.indexOf(e.id);
    if (ra >= 0) e.a.edges.splice(ra, 1);
    const rb = e.b.edges.indexOf(e.id);
    if (rb >= 0) e.b.edges.splice(rb, 1);
  }

  /** nearest point on an alive edge within r (filter(edge) optional) → shared result or null */
  nearestEdge(x, z, r, filter) {
    let bd = r * r;
    let found = false;
    this.hash.forBox(x - r, z - r, x + r, z + r, (b) => {
      for (let i = 0; i < b.length; i++) {
        const it = b[i];
        const e = it.e;
        if (!e.alive || (filter && !filter(e))) continue;
        const p = e.pts[it.k];
        const q = e.pts[it.k + 1];
        closest(x, z, p.x, p.z, q.x, q.z, _c);
        if (_c.d2 < bd) {
          bd = _c.d2;
          found = true;
          _hit.edge = e;
          _hit.k = it.k;
          _hit.t = _c.t;
          _hit.x = _c.x;
          _hit.z = _c.z;
        }
      }
    });
    if (!found) return null;
    _hit.d = Math.sqrt(bd);
    return _hit;
  }

  /** split edge e at piece k, param t → node (reuses an end / vertex node when very close) */
  splitEdge(e, k, t) {
    const p = e.pts[k];
    const q = e.pts[k + 1];
    const x = p.x + (q.x - p.x) * t;
    const z = p.z + (q.z - p.z) * t;
    if (Math.hypot(x - e.a.x, z - e.a.z) < 1.5) return e.a;
    if (Math.hypot(x - e.b.x, z - e.b.z) < 1.5) return e.b;
    const n = this.node(x, z);
    const p1 = e.pts.slice(0, k + 1);
    const p2 = e.pts.slice(k + 1);
    // drop vertices that would sit almost on the split point
    if (p1.length > 1 && Math.hypot(p1[p1.length - 1].x - x, p1[p1.length - 1].z - z) < 0.5) p1.pop();
    if (p2.length > 1 && Math.hypot(p2[0].x - x, p2[0].z - z) < 0.5) p2.shift();
    p1.push({ x, z });
    p2.unshift({ x, z });
    this.removeEdge(e);
    this.addEdge(e.a, n, p1, e.attrs);
    this.addEdge(n, e.b, p2, e.attrs);
    this.stats.splits++;
    return n;
  }

  /** node at (x, z): an existing node within r, else a split of an edge within r, else null */
  attachPoint(x, z, r, filter) {
    const n = this.nearNode(x, z, r);
    if (n && (!filter || n.edges.some((id) => filter(this.edges[id])))) return n;
    const h = this.nearestEdge(x, z, r, filter);
    if (h) {
      const e = h.edge;
      const k = h.k;
      const t = h.t;
      // prefer an existing end node when the hit lies close to it
      const ra = Math.hypot(h.x - e.a.x, h.z - e.a.z);
      const rb = Math.hypot(h.x - e.b.x, h.z - e.b.z);
      if (ra < r * 0.7 && ra <= rb) return e.a;
      if (rb < r * 0.7) return e.b;
      return this.splitEdge(e, k, t);
    }
    return null;
  }

  /**
   * blockedMask(pts, attrs, opts) → Uint8Array per point: 1 where the polyline runs closely
   * parallel to an existing road or crosses it at a shallow angle.
   */
  blockedMask(pts, attrs, opts) {
    const n = pts.length;
    const mask = new Uint8Array(n);
    const half = attrs.half || 4;
    const cosPar = Math.cos(opts.minAngle || 0.52);
    const margin = opts.sep === undefined ? 20 : opts.sep;
    const endFree = opts.endFree === undefined ? 0 : opts.endFree;
    let s = 0;
    const L = polyLength(pts);
    for (let i = 0; i < n; i++) {
      if (i > 0) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      if (s < endFree || L - s < endFree) continue;
      const a = pts[i > 0 ? i - 1 : 0];
      const b = pts[i < n - 1 ? i + 1 : n - 1];
      let dx = b.x - a.x;
      let dz = b.z - a.z;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      const x = pts[i].x;
      const z = pts[i].z;
      const R = half + margin + 22;
      let blocked = false;
      this.hash.forBox(x - R, z - R, x + R, z + R, (bk) => {
        if (blocked) return;
        for (let j = 0; j < bk.length; j++) {
          const it = bk[j];
          const e = it.e;
          if (!e.alive) continue;
          const oa = e.attrs;
          if (opts.ignore && opts.ignore(oa)) continue;
          const p = e.pts[it.k];
          const q = e.pts[it.k + 1];
          closest(x, z, p.x, p.z, q.x, q.z, _c);
          const lim = half + (oa.half || 4) + margin;
          if (_c.d2 > lim * lim) continue;
          let ex = q.x - p.x;
          let ez = q.z - p.z;
          const el = Math.hypot(ex, ez) || 1;
          ex /= el;
          ez /= el;
          const dot = Math.abs(ex * dx + ez * dz);
          if (dot > cosPar) {
            blocked = true;
            return;
          }
          // a crossing / touching road at a fine angle: only hard overlaps block
          const hard = half + (oa.half || 4) + 1;
          if (_c.d2 < hard * hard && (oa.exclusive || (oa.ramp && !attrs.gradeSep))) {
            blocked = true;
            return;
          }
        }
      });
      if (blocked) mask[i] = 1;
    }
    return mask;
  }

  /**
   * insert(pts, attrs, opts) → number of edges created. opts: {snap (m), force (skip the
   * parallel check), sep, minAngle, minRun, gradeSep (this road passes over / under others),
   * endFree}
   */
  insert(pts, attrs, opts = {}) {
    if (!pts || pts.length < 2) return 0;
    if (opts.force) return this._insertRun(pts, attrs, opts);
    const mask = this.blockedMask(pts, attrs, opts);
    let made = 0;
    let start = -1;
    const minRun = opts.minRun || 24;
    const flush = (i0, i1) => {
      if (i1 - i0 < 1) return;
      const run = pts.slice(i0, i1 + 1);
      if (polyLength(run) < minRun) return;
      made += this._insertRun(run, attrs, opts);
    };
    for (let i = 0; i < pts.length; i++) {
      if (!mask[i]) {
        if (start < 0) start = i;
      } else {
        if (start >= 0) flush(start, i - 1);
        start = -1;
        this.stats.blocked++;
      }
    }
    if (start >= 0) flush(start, pts.length - 1);
    return made;
  }

  _insertRun(pts, attrs, opts) {
    const snap = opts.snap === undefined ? 12 : opts.snap;
    const gs = !!attrs.gradeSep;
    const isSep = (oa) => gs || !!oa.gradeSep || !!oa.exclusive !== !!attrs.exclusive;
    const join = (e) => canJoin(attrs, e.attrs);
    pts = pts.map((p) => ({ x: p.x, z: p.z }));
    // ---- crossings with existing edges
    const xs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const seen = new Set();
      this.hash.forBox(Math.min(p.x, q.x), Math.min(p.z, q.z), Math.max(p.x, q.x), Math.max(p.z, q.z), (bk) => {
        for (let j = 0; j < bk.length; j++) {
          const it = bk[j];
          const e = it.e;
          if (!e.alive || seen.has(it)) continue;
          seen.add(it);
          const a = e.pts[it.k];
          const b = e.pts[it.k + 1];
          const r = segX(p.x, p.z, q.x, q.z, a.x, a.z, b.x, b.z);
          if (!r) continue;
          xs.push({ s: i + r[0], e, k: it.k, u: r[1], x: p.x + (q.x - p.x) * r[0], z: p.z + (q.z - p.z) * r[0], sep: isSep(e.attrs) });
        }
      });
    }
    xs.sort((m, n) => m.s - n.s);
    // ---- end attachments
    const first = this.attachPoint(pts[0].x, pts[0].z, snap, opts.endJoin || join);
    const startNode = first || this.node(pts[0].x, pts[0].z);
    // ---- walk the crossings: chain of (node, param)
    const chain = [{ node: startNode, s: 0 }];
    const total = pts.length - 1;
    let lastP = { x: startNode.x, z: startNode.z };
    for (const c of xs) {
      if (c.sep) {
        this.crossings.push({ x: c.x, z: c.z, a: attrs, b: c.e.attrs });
        continue;
      }
      // ignore touches right at the attached ends
      if (Math.hypot(c.x - startNode.x, c.z - startNode.z) < 3) continue;
      if (Math.hypot(c.x - pts[total].x, c.z - pts[total].z) < 3 && c.s > total - 0.5) continue;
      let e = c.e;
      let node = null;
      if (!e.alive) {
        // the edge was split by an earlier crossing of this insert: find its live piece
        const h = this.nearestEdge(c.x, c.z, 0.6, join);
        if (!h) continue;
        e = h.edge;
        c.k = h.k;
        c.u = h.t;
      }
      const mr = opts.merge === undefined ? 9 : opts.merge;
      if (Math.hypot(c.x - e.a.x, c.z - e.a.z) < mr) node = e.a;
      else if (Math.hypot(c.x - e.b.x, c.z - e.b.z) < mr) node = e.b;
      if (!node) node = this.splitEdge(e, c.k, c.u);
      const prev = chain[chain.length - 1];
      if (node === prev.node) continue;
      if (Math.hypot(node.x - lastP.x, node.z - lastP.z) < 6) {
        // two crossings almost on top of each other: keep the first
        continue;
      }
      chain.push({ node, s: c.s });
      lastP = { x: node.x, z: node.z };
    }
    const last = this.attachPoint(pts[total].x, pts[total].z, snap, opts.endJoin || join);
    const endNode = last || this.node(pts[total].x, pts[total].z);
    if (endNode !== chain[chain.length - 1].node) chain.push({ node: endNode, s: total });
    else chain[chain.length - 1].s = total;
    // ---- edges between consecutive chain nodes
    let made = 0;
    for (let c = 0; c < chain.length - 1; c++) {
      const A = chain[c];
      const B = chain[c + 1];
      if (A.node === B.node) continue;
      const sub = [{ x: A.node.x, z: A.node.z }];
      for (let i = Math.floor(A.s) + 1; i <= Math.ceil(B.s) - 1 && i <= total; i++) if (i > A.s + 1e-6 && i < B.s - 1e-6) sub.push(pts[i]);
      sub.push({ x: B.node.x, z: B.node.z });
      // skip a duplicate of an existing direct connection
      let dup = false;
      for (const id of A.node.edges) {
        const e = this.edges[id];
        if ((e.a === B.node || e.b === B.node) && Math.abs(e.len - polyLength(sub)) < 0.25 * e.len + 4) {
          // same end nodes: a duplicate only when the middle runs along the existing edge
          const mid = sub[sub.length >> 1];
          let best = Infinity;
          for (let k = 0; k < e.pts.length - 1; k++) {
            closest(mid.x, mid.z, e.pts[k].x, e.pts[k].z, e.pts[k + 1].x, e.pts[k + 1].z, _c);
            if (_c.d2 < best) best = _c.d2;
          }
          if (best < 25) dup = true;
        }
      }
      if (dup) continue;
      if (polyLength(sub) < 2) continue;
      this.addEdge(A.node, B.node, sub, attrs);
      made++;
    }
    this.stats.inserted += made;
    return made;
  }

  /** dead-end nodes (degree 1) */
  deadEnds() {
    const out = [];
    for (const n of this.nodes) if (n.alive && n.edges.length === 1) out.push(n);
    return out;
  }

  /** direction into a dead end node (from its edge) */
  endDir(n) {
    const e = this.edges[n.edges[0]];
    const pts = e.pts;
    const atA = e.a === n;
    const p0 = atA ? pts[0] : pts[pts.length - 1];
    let i = atA ? 1 : pts.length - 2;
    // look back a few metres for a stable direction
    let p1 = pts[i];
    while (Math.hypot(p1.x - p0.x, p1.z - p0.z) < 10 && i > 0 && i < pts.length - 1) {
      i += atA ? 1 : -1;
      p1 = pts[i];
    }
    const dx = p0.x - p1.x;
    const dz = p0.z - p1.z;
    const l = Math.hypot(dx, dz) || 1;
    return { x: dx / l, z: dz / l, edge: e };
  }

  /** first alive edge hit by the ray from (x, z) along (dx, dz) within len → {edge, k, u, d, x, z} */
  rayHit(x, z, dx, dz, len, filter) {
    const x1 = x + dx * len;
    const z1 = z + dz * len;
    let best = null;
    this.hash.forBox(Math.min(x, x1), Math.min(z, z1), Math.max(x, x1), Math.max(z, z1), (bk) => {
      for (let j = 0; j < bk.length; j++) {
        const it = bk[j];
        const e = it.e;
        if (!e.alive || (filter && !filter(e))) continue;
        const a = e.pts[it.k];
        const b = e.pts[it.k + 1];
        const r = segX(x, z, x1, z1, a.x, a.z, b.x, b.z);
        if (!r || r[0] * len < 0.5) continue;
        if (!best || r[0] * len < best.d) best = { edge: e, k: it.k, u: r[1], d: r[0] * len, x: x + dx * len * r[0], z: z + dz * len * r[0] };
      }
    });
    return best;
  }

  /** remove dangling stubs shorter than minLen (repeatedly), except kept / intended dead ends */
  pruneStubs(minLen, keepFn) {
    let changed = true;
    let removed = 0;
    while (changed) {
      changed = false;
      for (const n of this.nodes) {
        if (!n.alive || n.edges.length !== 1 || n.keep) continue;
        const e = this.edges[n.edges[0]];
        if (e.len >= minLen || (keepFn && keepFn(e))) continue;
        const other = e.a === n ? e.b : e.a;
        if (other.edges.length === 1) continue; // isolated piece: handled by components
        this.removeEdge(e);
        n.alive = false;
        removed++;
        changed = true;
      }
    }
    return removed;
  }

  /** connected components → {label: Int32Array(node count), sizes: [total edge length per label]} */
  components() {
    const label = new Int32Array(this.nodes.length).fill(-1);
    const sizes = [];
    let next = 0;
    for (const n of this.nodes) {
      if (!n.alive || n.edges.length === 0 || label[n.id] >= 0) continue;
      let len = 0;
      const stack = [n];
      label[n.id] = next;
      while (stack.length) {
        const cur = stack.pop();
        for (const id of cur.edges) {
          const e = this.edges[id];
          if (!e.alive) continue;
          const o = e.a === cur ? e.b : e.a;
          if (label[o.id] < 0) {
            label[o.id] = next;
            len += e.len;
            stack.push(o);
          } else if (o.id > cur.id) len += e.len * 0.5;
        }
      }
      sizes.push(len);
      next++;
    }
    return { label, sizes };
  }

  /**
   * collapseShort(minLen, ok) → count: an edge shorter than minLen between two junctions
   * (staggered T-junctions a few metres apart) becomes one junction at its midpoint. Only edges
   * and neighbours passing ok(edge); kept nodes, parallel edges and > 4 arms are left alone.
   */
  collapseShort(minLen, ok) {
    let count = 0;
    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      if (!e.alive || e.len >= minLen || (ok && !ok(e))) continue;
      const A = e.a;
      const B = e.b;
      if (A === B || A.keep || B.keep || A.edges.length < 3 || B.edges.length < 3 || A.edges.length + B.edges.length - 2 > 4) continue;
      const others = [];
      const far = new Set();
      let fine = true;
      for (const N of [A, B]) {
        for (const id of N.edges) {
          const f = this.edges[id];
          if (f === e) continue;
          const o = f.a === N ? f.b : f.a;
          if ((ok && !ok(f)) || o === A || o === B || far.has(o)) {
            fine = false;
            break;
          }
          far.add(o);
          others.push({ f, N });
        }
        if (!fine) break;
      }
      if (!fine) continue;
      const m = this.node((A.x + B.x) * 0.5, (A.z + B.z) * 0.5);
      this.removeEdge(e);
      for (const { f, N } of others) {
        this.removeEdge(f);
        const pts = f.pts.map((p) => ({ x: p.x, z: p.z }));
        if (f.a === N) {
          if (pts.length > 2 && Math.hypot(pts[1].x - m.x, pts[1].z - m.z) < 2) pts.splice(1, 1);
          this.addEdge(m, f.b, pts, f.attrs);
        } else {
          if (pts.length > 2 && Math.hypot(pts[pts.length - 2].x - m.x, pts[pts.length - 2].z - m.z) < 2) pts.splice(pts.length - 2, 1);
          this.addEdge(f.a, m, pts, f.attrs);
        }
      }
      A.alive = false;
      B.alive = false;
      count++;
    }
    return count;
  }

  /** merge degree-2 chains of compatible edges with a smooth joint into single edges */
  mergeChains(compatible) {
    let merged = 0;
    for (const n of this.nodes) {
      if (!n.alive || n.keep || n.edges.length !== 2) continue;
      const e1 = this.edges[n.edges[0]];
      const e2 = this.edges[n.edges[1]];
      if (e1 === e2 || !e1.alive || !e2.alive) continue;
      if (e1.attrs !== e2.attrs && !(compatible && compatible(e1.attrs, e2.attrs))) continue;
      const o1 = e1.a === n ? e1.b : e1.a;
      const o2 = e2.a === n ? e2.b : e2.a;
      if (o1 === o2) continue; // would create a loop edge
      // smooth joint?
      const p1 = e1.a === n ? e1.pts.slice().reverse() : e1.pts; // ends at n
      const p2 = e2.a === n ? e2.pts : e2.pts.slice().reverse(); // starts at n
      const a = p1[p1.length - 2];
      const b = p2[1];
      const d1x = n.x - a.x;
      const d1z = n.z - a.z;
      const d2x = b.x - n.x;
      const d2z = b.z - n.z;
      const cos = (d1x * d2x + d1z * d2z) / ((Math.hypot(d1x, d1z) * Math.hypot(d2x, d2z)) || 1);
      if (cos < 0.8) continue;
      // keep one-way direction consistent
      if (e1.attrs.oneWay || e2.attrs.oneWay) {
        const in1 = e1.b === n;
        const out2 = e2.a === n;
        if (in1 !== out2) continue;
      }
      const pts = p1.concat(p2.slice(1));
      const attrs = e1.attrs;
      this.removeEdge(e1);
      this.removeEdge(e2);
      n.alive = false;
      if (attrs.oneWay && e1.b !== n) {
        // e1 runs n → o1: the merged edge must run o2 → … → o1
        this.addEdge(o2, o1, pts.reverse(), attrs);
      } else {
        this.addEdge(o1, o2, pts, attrs);
      }
      merged++;
    }
    return merged;
  }
}
