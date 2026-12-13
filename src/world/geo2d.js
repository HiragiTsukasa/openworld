// MUGEN CITY — small 2D geometry helpers for the world modules (pure, no dependencies).
// All coordinates are world x / z in meters. Polygons are flat arrays [x0, z0, x1, z1, ...].

/**
 * closestOnSeg(px, pz, ax, az, bx, bz, out) → out {t, x, z, d2}. Closest point on the segment
 * a→b to p; `t` is clamped to 0..1, `d2` is the squared distance.
 */
export function closestOnSeg(px, pz, ax, az, bx, bz, out) {
  const ex = bx - ax;
  const ez = bz - az;
  const len2 = ex * ex + ez * ez;
  let t = len2 > 1e-12 ? ((px - ax) * ex + (pz - az) * ez) / len2 : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const x = ax + ex * t;
  const z = az + ez * t;
  out.t = t;
  out.x = x;
  out.z = z;
  out.d2 = (px - x) * (px - x) + (pz - z) * (pz - z);
  return out;
}

/**
 * pointInPoly(x, z, poly) → true when the point lies inside the flat polygon (even-odd rule).
 */
export function pointInPoly(x, z, poly) {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = poly[i];
    const zi = poly[i + 1];
    const xj = poly[j];
    const zj = poly[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** polyArea(poly) → signed area (positive when counter-clockwise in the x / z plane). */
export function polyArea(poly) {
  let a = 0;
  const n = poly.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) a += poly[j] * poly[i + 1] - poly[i] * poly[j + 1];
  return a * 0.5;
}

/** polyBounds(poly, out) → out {minX, minZ, maxX, maxZ}. */
export function polyBounds(poly, out) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    if (poly[i] < minX) minX = poly[i];
    if (poly[i] > maxX) maxX = poly[i];
    if (poly[i + 1] < minZ) minZ = poly[i + 1];
    if (poly[i + 1] > maxZ) maxZ = poly[i + 1];
  }
  out.minX = minX;
  out.minZ = minZ;
  out.maxX = maxX;
  out.maxZ = maxZ;
  return out;
}

const _rsd = { t: 0, x: 0, z: 0, d2: 0 };

/**
 * rectSegDistance(cx, cz, hw, hd, ax, az, bx, bz) → distance between an axis-aligned rectangle
 * (centre, half sizes) and a segment (0 when they touch / overlap).
 */
export function rectSegDistance(cx, cz, hw, hd, ax, az, bx, bz) {
  // segment in rectangle space
  const x0 = ax - cx;
  const z0 = az - cz;
  const x1 = bx - cx;
  const z1 = bz - cz;
  // Liang–Barsky: does the segment cross the rectangle?
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dz = z1 - z0;
  let hit = true;
  for (let i = 0; i < 4; i++) {
    const pi = i === 0 ? -dx : i === 1 ? dx : i === 2 ? -dz : dz;
    const qi = i === 0 ? x0 + hw : i === 1 ? hw - x0 : i === 2 ? z0 + hd : hd - z0;
    if (Math.abs(pi) < 1e-12) {
      if (qi < 0) {
        hit = false;
        break;
      }
    } else {
      const r = qi / pi;
      if (pi < 0) {
        if (r > t1) {
          hit = false;
          break;
        }
        if (r > t0) t0 = r;
      } else {
        if (r < t0) {
          hit = false;
          break;
        }
        if (r < t1) t1 = r;
      }
    }
  }
  if (hit) return 0;
  // otherwise the minimum is reached at a segment end point or at a rectangle corner
  let best = Infinity;
  for (let i = 0; i < 2; i++) {
    const ox = Math.max(Math.abs(i === 0 ? x0 : x1) - hw, 0);
    const oz = Math.max(Math.abs(i === 0 ? z0 : z1) - hd, 0);
    const d = ox * ox + oz * oz;
    if (d < best) best = d;
  }
  const tmp = _rsd;
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sz = -1; sz <= 1; sz += 2) {
      closestOnSeg(sx * hw, sz * hd, x0, z0, x1, z1, tmp);
      if (tmp.d2 < best) best = tmp.d2;
    }
  }
  return Math.sqrt(best);
}

/**
 * catmullRom(ctrl, step) → [{x, z}] polyline through the control points [{x, z}], sampled
 * roughly every `step` meters (centripetal-free uniform Catmull–Rom; end tangents are clamped).
 */
export function catmullRom(ctrl, step) {
  const out = [];
  const n = ctrl.length;
  if (n === 0) return out;
  out.push({ x: ctrl[0].x, z: ctrl[0].z });
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[i > 0 ? i - 1 : 0];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[i + 2 < n ? i + 2 : n - 1];
    const len = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const steps = Math.max(1, Math.round(len / step));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const z = 0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
      out.push({ x, z });
    }
  }
  return out;
}

/**
 * Uniform grid hash for static 2D items (boxes). `insert` stores an item in every cell its
 * bounding box touches; `cell(x, z)` returns the (possibly undefined) bucket of a point.
 */
export class GridHash {
  /** @param {number} cellSize */
  constructor(cellSize) {
    this.cell = cellSize;
    this.inv = 1 / cellSize;
    /** @type {Map<number, any[]>} */
    this.map = new Map();
  }

  key(ix, iz) {
    return (ix + 32768) * 65536 + (iz + 32768);
  }

  insert(minX, minZ, maxX, maxZ, item) {
    const x0 = Math.floor(minX * this.inv);
    const x1 = Math.floor(maxX * this.inv);
    const z0 = Math.floor(minZ * this.inv);
    const z1 = Math.floor(maxZ * this.inv);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = this.key(ix, iz);
        let b = this.map.get(k);
        if (!b) {
          b = [];
          this.map.set(k, b);
        }
        b.push(item);
      }
    }
  }

  /** bucket of the cell containing (x, z), or undefined */
  at(x, z) {
    return this.map.get(this.key(Math.floor(x * this.inv), Math.floor(z * this.inv)));
  }

  /**
   * forBox(minX, minZ, maxX, maxZ, fn) — calls fn(bucket) for every non-empty cell touching the
   * box (items spanning several cells are visited more than once).
   */
  forBox(minX, minZ, maxX, maxZ, fn) {
    const x0 = Math.floor(minX * this.inv);
    const x1 = Math.floor(maxX * this.inv);
    const z0 = Math.floor(minZ * this.inv);
    const z1 = Math.floor(maxZ * this.inv);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const b = this.map.get(this.key(ix, iz));
        if (b) fn(b);
      }
    }
  }
}

/**
 * MinHeap keyed by a number (A* open list).
 */
export class MinHeap {
  constructor() {
    this.keys = [];
    this.vals = [];
  }

  get size() {
    return this.keys.length;
  }

  clear() {
    this.keys.length = 0;
    this.vals.length = 0;
  }

  push(key, val) {
    const keys = this.keys;
    const vals = this.vals;
    let i = keys.length;
    keys.push(key);
    vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = key;
    vals[i] = val;
  }

  pop() {
    const keys = this.keys;
    const vals = this.vals;
    const top = vals[0];
    const key = keys.pop();
    const val = vals.pop();
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c];
        vals[i] = vals[c];
        i = c;
      }
      keys[i] = key;
      vals[i] = val;
    }
    return top;
  }
}
