// MUGEN CITY — traffic helper: lane / connector path cursor (used by aidriver.js, traffic.js).
//
// A driver's road path is a virtual sequence of polylines:
//   current lane → connector(lane, plan[0]) → plan[0] → connector(plan[0], plan[1]) → …
// Lanes come from G.roads.lanes ({points, cum, length, next, turns, …}); connectors are smooth
// polylines through the intersection sampled from G.roads.connectorPoint and cached here.
// The cursor tracks the REAR AXLE of the vehicle (pure pursuit reference point): rail vehicles
// advance it by speed·dt, physics vehicles project their rear axle onto the current element.
//
// Everything here is allocation-free in steady state (connectors are cached on first use).

import { G } from '../core/game.js';

const CONN_SAMPLES = 8;
const CONN_CACHE_MAX = 6000;
const connCache = new Map();
const _pa = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };

/** lane object from an id or an object (or null) */
export function laneOf(l) {
  if (l === null || l === undefined) return null;
  if (typeof l === 'object') return l;
  const lanes = G.roads && G.roads.lanes;
  return lanes ? lanes[l] || null : null;
}

/** turn manoeuvre from lane a into lane b ('straight' | 'left' | 'right' | 'uturn' | null) */
export function turnOf(a, b) {
  if (!a || !b || !a.next) return null;
  const i = a.next.indexOf(b.id);
  if (i < 0) return null;
  return a.turns ? a.turns[i] || 'straight' : 'straight';
}

/**
 * connector(a, b) → cached polyline {points, cum, length, a, b, turn, speedLimit} through the
 * intersection from the end of lane a to the start of lane b.
 */
export function connector(a, b) {
  const key = a.id * 262144 + b.id;
  let c = connCache.get(key);
  if (c) return c;
  if (connCache.size > CONN_CACHE_MAX) connCache.clear();
  const roads = G.roads;
  const points = [];
  const cum = [0];
  for (let i = 0; i <= CONN_SAMPLES; i++) {
    let p;
    if (roads && roads.connectorPoint) p = roads.connectorPoint(a, b, i / CONN_SAMPLES, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
    else {
      // straight blend fallback
      const pa = a.points[a.points.length - 1];
      const pb = b.points[0];
      const t = i / CONN_SAMPLES;
      p = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t, z: pa.z + (pb.z - pa.z) * t };
    }
    points.push({ x: p.x, y: p.y, z: p.z });
    if (i > 0) {
      const q = points[i - 1];
      cum.push(cum[i - 1] + Math.hypot(p.x - q.x, p.z - q.z));
    }
  }
  c = {
    conn: true,
    a,
    b,
    points,
    cum,
    bad: connBad(a, b, points),
    length: cum[cum.length - 1],
    turn: turnOf(a, b) || 'straight',
    speedLimit: Math.min(a.speedLimit || 13, b.speedLimit || 13),
    width: Math.min(a.width || 3.2, b.width || 3.2),
  };
  connCache.set(key, c);
  return c;
}

/**
 * a connector that loops or hooks back (overlapping junction clusters can join lanes whose ends
 * face away from each other): drivers avoid it when they have a choice
 */
function connBad(a, b, pts) {
  const pa = a.points;
  const pb = b.points;
  if (!pa || pa.length < 2 || !pb || pb.length < 2) return false;
  let hx = pa[pa.length - 1].x - pa[pa.length - 2].x;
  let hz = pa[pa.length - 1].z - pa[pa.length - 2].z;
  const h0 = Math.atan2(hx, hz);
  let sum = 0;
  let maxD = 0;
  let prev = h0;
  for (let i = 1; i <= pts.length; i++) {
    if (i < pts.length) {
      hx = pts[i].x - pts[i - 1].x;
      hz = pts[i].z - pts[i - 1].z;
      if (hx * hx + hz * hz < 1e-6) continue;
    } else {
      hx = pb[1].x - pb[0].x;
      hz = pb[1].z - pb[0].z;
    }
    const h = Math.atan2(hx, hz);
    let d = h - prev;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    sum += Math.abs(d);
    if (Math.abs(d) > maxD) maxD = Math.abs(d);
    prev = h;
  }
  let net = prev - h0;
  while (net > Math.PI) net -= Math.PI * 2;
  while (net < -Math.PI) net += Math.PI * 2;
  if (maxD > 1.25 || sum > Math.abs(net) + 0.9) return true;
  // tighter than a car can turn (circumradius of consecutive samples)
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const ab = Math.hypot(b.x - a.x, b.z - a.z);
    const bc = Math.hypot(c.x - b.x, c.z - b.z);
    const ca = Math.hypot(a.x - c.x, a.z - c.z);
    const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    if (cross > 1e-4 && (ab * bc * ca) / (2 * cross) < 3.8) return true;
  }
  return false;
}

export function clearConnectorCache() {
  connCache.clear();
}

/** index k with cum[k] <= s < cum[k+1] (binary search) */
function segIndex(cum, s) {
  let lo = 0;
  let hi = cum.length - 2;
  if (hi <= 0) return 0;
  if (s <= cum[0]) return 0;
  if (s >= cum[hi]) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * polyPoint(el, s, out) → out {x, y, z, dx, dz}: point + unit direction on a lane / connector
 * polyline at arc length s (clamped).
 */
export function polyPoint(el, s, out) {
  const pts = el.points;
  const cum = el.cum;
  const n = pts.length;
  if (n < 2) {
    const p = pts[0] || _pa;
    out.x = p.x;
    out.y = p.y;
    out.z = p.z;
    out.dx = 0;
    out.dz = 1;
    return out;
  }
  const k = segIndex(cum, s);
  const a = pts[k];
  const b = pts[k + 1];
  const len = cum[k + 1] - cum[k];
  let t = len > 1e-6 ? (s - cum[k]) / len : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  let dx = b.x - a.x;
  let dz = b.z - a.z;
  const l = Math.hypot(dx, dz);
  if (l > 1e-6) {
    dx /= l;
    dz /= l;
  } else {
    dx = 0;
    dz = 1;
  }
  out.dx = dx;
  out.dz = dz;
  return out;
}

/**
 * projectPoly(el, x, z, sHint, out) → out {s, lat, dist}: closest point on the polyline near
 * arc length sHint (local search). lat = signed lateral offset, + = left of the driving direction.
 */
export function projectPoly(el, x, z, sHint, out, wide) {
  const pts = el.points;
  const cum = el.cum;
  const n = pts.length;
  const k0 = segIndex(cum, sHint);
  const r = wide ? n : 3;
  let lo = k0 - r;
  let hi = k0 + r;
  if (lo < 0) lo = 0;
  if (hi > n - 2) hi = n - 2;
  let best = Infinity;
  let bs = sHint;
  let blat = 0;
  for (let k = lo; k <= hi; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const l2 = ex * ex + ez * ez;
    let t = l2 > 1e-9 ? ((x - a.x) * ex + (z - a.z) * ez) / l2 : 0;
    // allow running past the ends of the whole polyline (overshoot detection)
    if (t < 0 && k > 0) t = 0;
    if (t > 1 && k < n - 2) t = 1;
    const px = a.x + ex * t;
    const pz = a.z + ez * t;
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d2 < best) {
      best = d2;
      const l = Math.sqrt(l2) || 1;
      bs = cum[k] + t * (cum[k + 1] - cum[k]);
      // left of (ex, ez) is (ez, -ex)
      blat = ((x - a.x) * ez - (z - a.z) * ex) / l;
    }
  }
  out.s = bs;
  out.lat = blat;
  out.dist = Math.sqrt(best);
  return out;
}

/**
 * PathCursor — position on the virtual lane / connector sequence.
 *   el      current polyline (lane or connector)
 *   onConn  el is a connector (then `lane` is the lane it leaves and plan[0] the lane it enters)
 *   lane    current lane (or the connector's source lane)
 *   s       arc length on el
 *   plan    upcoming lanes (lane objects)
 *   picker  {pickNext(lane, cursor) → lane | null} — extends the plan on demand
 */
export class PathCursor {
  constructor() {
    this.el = null;
    this.lane = null;
    this.onConn = false;
    this.s = 0;
    this.plan = [];
    this.picker = null;
    this.ended = false;
    /** distance travelled since the last reset (m) */
    this.odo = 0;
    this._proj = { s: 0, lat: 0, dist: 0 };
    this._w = { x: 0, y: 0, z: 0, dx: 0, dz: 1, end: false, el: null, s: 0, lane: null };
  }

  get valid() {
    return !!this.el;
  }

  /** set(lane, s) — put the cursor on a lane (clears the plan) */
  set(lane, s) {
    const l = laneOf(lane);
    this.el = l;
    this.lane = l;
    this.onConn = false;
    this.s = l ? Math.max(0, Math.min(l.length, s || 0)) : 0;
    this.plan.length = 0;
    this.ended = false;
    return this;
  }

  clear() {
    this.el = null;
    this.lane = null;
    this.onConn = false;
    this.plan.length = 0;
    this.ended = false;
  }

  /** planAt(i) → plan[i], extending the plan through the picker (null at a route end) */
  planAt(i) {
    const plan = this.plan;
    while (plan.length <= i) {
      const from = plan.length ? plan[plan.length - 1] : this.onConn ? null : this.lane;
      if (!from || !this.picker) return null;
      const nx = this.picker.pickNext(from, this);
      if (!nx) return null;
      plan.push(nx);
    }
    return plan[i];
  }

  /** the lane after the current lane (connector destination while in a connector) */
  get nextLane() {
    return this.planAt(0);
  }

  /** remaining distance on the current element */
  get remaining() {
    return this.el ? this.el.length - this.s : 0;
  }

  /** replan() — drop the plan (picker decides again) */
  replan() {
    if (this.onConn) {
      // keep the lane the connector leads to
      this.plan.length = Math.min(this.plan.length, 1);
    } else this.plan.length = 0;
    this.ended = false;
  }

  /** moves to the next element; false at a route end */
  _step() {
    if (this.onConn) {
      const nx = this.plan.shift();
      this.el = nx;
      this.lane = nx;
      this.onConn = false;
      return true;
    }
    const nx = this.planAt(0);
    if (!nx) return false;
    const c = connector(this.lane, nx);
    if (c.length < 0.05) {
      this.plan.shift();
      this.el = nx;
      this.lane = nx;
      this.onConn = false;
    } else {
      this.el = c;
      this.onConn = true;
    }
    return true;
  }

  /** advance(ds) — moves forward along the path (rail mode); returns false at a route end */
  advance(ds) {
    if (!this.el) return false;
    this.s += ds;
    this.odo += ds;
    let guard = 0;
    while (this.s > this.el.length && guard++ < 16) {
      const over = this.s - this.el.length;
      if (!this._step()) {
        this.s = this.el.length;
        this.ended = true;
        return false;
      }
      this.s = over;
    }
    this.ended = false;
    return true;
  }

  /**
   * project(x, z) → {s, lat, dist} — tracks a physics vehicle's reference point, stepping onto
   * the next element when it passed the end of the current one.
   */
  project(x, z) {
    const pr = this._proj;
    if (!this.el) {
      pr.lat = 0;
      pr.dist = Infinity;
      return pr;
    }
    let guard = 0;
    for (;;) {
      projectPoly(this.el, x, z, this.s, pr, false);
      const ds = pr.s - this.s;
      if (ds > 0) this.odo += ds;
      if (pr.s > this.el.length - 0.02 && guard++ < 4) {
        const over = Math.max(0, pr.s - this.el.length);
        const before = this.el;
        if (!this._step()) {
          this.s = this.el.length;
          this.ended = true;
          return pr;
        }
        this.s = Math.min(over, this.el.length);
        if (this.el === before) break;
        continue;
      }
      this.s = pr.s < 0 ? 0 : pr.s;
      break;
    }
    return pr;
  }

  /**
   * walk(dist, out?) → point dist metres ahead of the cursor (extending the plan); out.end is
   * true when the route ended before (the point is then clamped to the end).
   */
  walk(dist, out) {
    const o = out || this._w;
    o.end = false;
    let el = this.el;
    if (!el) return null;
    let s = this.s + dist;
    let onConn = this.onConn;
    let lane = this.lane;
    let pi = 0;
    let guard = 0;
    while (s > el.length && guard++ < 24) {
      s -= el.length;
      if (onConn) {
        const nx = this.planAt(pi);
        if (!nx) {
          s = el.length;
          o.end = true;
          break;
        }
        el = nx;
        lane = nx;
        pi++;
        onConn = false;
      } else {
        const nx = this.planAt(pi);
        if (!nx) {
          s = el.length;
          o.end = true;
          break;
        }
        const c = connector(lane, nx);
        if (c.length < 0.05) {
          el = nx;
          lane = nx;
          pi++;
        } else {
          el = c;
          onConn = true;
        }
      }
    }
    if (s < 0) s = 0;
    polyPoint(el, s, o);
    o.el = el;
    o.s = s;
    o.lane = lane;
    return o;
  }

  /**
   * sample(step, maxDist, S) — fills the sampler S (see PathSamples) with points every `step`
   * metres ahead (first at 0), plus the lane-end events (stop lines) met on the way.
   */
  sample(step, maxDist, S) {
    S.n = 0;
    S.nEv = 0;
    S.end = Infinity;
    let el = this.el;
    if (!el) return S;
    let s = this.s;
    let onConn = this.onConn;
    let lane = this.lane;
    let pi = 0;
    let d = 0;
    const p = _pa;
    let guard = 0;
    while (S.n < S.cap && guard++ < 400) {
      if (s > el.length) {
        // crossing into the next element
        const over = s - el.length;
        if (onConn) {
          const nx = this.planAt(pi);
          if (!nx) {
            S.end = d - over;
            break;
          }
          el = nx;
          lane = nx;
          pi++;
          onConn = false;
          s = over;
          continue;
        }
        const nx = this.planAt(pi);
        const dEnd = d - over;
        if (S.nEv < S.evCap) {
          const e = S.ev[S.nEv++];
          e.d = dEnd;
          e.lane = lane;
          e.next = nx;
          e.turn = nx ? turnOf(lane, nx) : null;
          e.conn = nx ? connector(lane, nx) : null;
        }
        if (!nx) {
          S.end = dEnd;
          break;
        }
        const c = connector(lane, nx);
        if (c.length < 0.05) {
          el = nx;
          lane = nx;
          pi++;
        } else {
          el = c;
          onConn = true;
        }
        s = over;
        continue;
      }
      polyPoint(el, s, p);
      const i = S.n++;
      S.x[i] = p.x;
      S.y[i] = p.y;
      S.z[i] = p.z;
      S.dx[i] = p.dx;
      S.dz[i] = p.dz;
      S.d[i] = d;
      S.lim[i] = el.speedLimit || (lane && lane.speedLimit) || 13;
      S.w[i] = el.width || (lane && lane.width) || 3.2;
      S.conn[i] = onConn ? 1 : 0;
      if (d >= maxDist) break;
      const st = d < 30 ? step : step * 2;
      s += st;
      d += st;
    }
    return S;
  }
}

/** preallocated sample buffers for PathCursor.sample */
export class PathSamples {
  constructor(cap) {
    this.cap = cap;
    this.n = 0;
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.z = new Float32Array(cap);
    this.dx = new Float32Array(cap);
    this.dz = new Float32Array(cap);
    this.d = new Float32Array(cap);
    this.lim = new Float32Array(cap);
    this.w = new Float32Array(cap);
    this.conn = new Uint8Array(cap);
    this.evCap = 4;
    this.nEv = 0;
    this.ev = [];
    for (let i = 0; i < this.evCap; i++) this.ev.push({ d: 0, lane: null, next: null, turn: null, conn: null });
    this.end = Infinity;
  }

  /**
   * locate(x, z, maxLat, out) → out {d, lat, i} of the nearest sample segment to (x, z), or
   * null when it is farther than maxLat from the sampled path.
   */
  locate(x, z, maxLat, out) {
    const n = this.n;
    let best = maxLat * maxLat;
    let bi = -1;
    let bt = 0;
    let blat = 0;
    for (let i = 0; i < n - 1; i++) {
      const ax = this.x[i];
      const az = this.z[i];
      const ex = this.x[i + 1] - ax;
      const ez = this.z[i + 1] - az;
      const l2 = ex * ex + ez * ez;
      if (l2 < 1e-6) continue;
      let t = ((x - ax) * ex + (z - az) * ez) / l2;
      if (t < 0) {
        if (i > 0) continue;
        if (t < -0.6) continue;
      }
      if (t > 1) {
        if (i < n - 2) continue;
        if (t > 1.6) continue;
      }
      const px = ax + ex * t;
      const pz = az + ez * t;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < best) {
        best = d2;
        bi = i;
        bt = t;
        const l = Math.sqrt(l2);
        blat = ((x - ax) * ez - (z - az) * ex) / l;
      }
    }
    if (bi < 0) return null;
    out.i = bi;
    out.d = this.d[bi] + (this.d[bi + 1] - this.d[bi]) * bt;
    out.lat = blat;
    return out;
  }
}
