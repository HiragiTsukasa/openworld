// MUGEN CITY — landmarks: free-form shapes on top of the lot-frame Builder (pure helpers).
//
// Stage 2 set pieces need more than axis-aligned boxes: oriented boxes and beams (cranes,
// lattice towers, trusses), lathed solids (domes, silos, lighthouses, lanterns, gondolas),
// tubes (rails, rims, pipes), Japanese roofs with curved eaves, gables, barrel vaults, sloped
// slabs (ramps, stairs) and oriented colliders. Everything is given in the Builder's current
// frame (lot frame or a `B.push` sub-frame) and written straight into its buckets, so the
// LOD1 / LOD2 `FarView` merging and dry runs work unchanged.

import { WHITE } from './lm_geom.js';

const T = [0, 0, 0];

// ---- tiny vector helpers (arrays [x, y, z]) ------------------------------------------------------
export const v3 = (x, y, z) => [x, y, z];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const vlerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function vnorm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** emit(B, key, P, N, UV, idx, col, glow) — raw triangles (lot-frame points / normals) into a bucket */
export function emit(B, key, P, N, UV, idx, c, g, G) {
  if (B.dry) return;
  const b = B.bucket(key);
  const n = P.length;
  b._grow(n, idx.length);
  const base = b.nv;
  const cc = c || WHITE;
  for (let i = 0; i < n; i++) {
    const p = P[i];
    const nn = N[i];
    B.toWorld(p[0], p[1], p[2], T);
    const nx = nn[0] * B.c + nn[2] * B.s;
    const nz = -nn[0] * B.s + nn[2] * B.c;
    const uv = UV ? UV[i] : null;
    b.vertex(T[0], T[1], T[2], nx, nn[1], nz, uv ? uv[0] : 0, uv ? uv[1] : 0, Array.isArray(cc[0]) ? cc[i] : cc, G ? G[i] : g || 0);
  }
  for (let i = 0; i < idx.length; i += 3) b.tri(base + idx[i], base + idx[i + 1], base + idx[i + 2]);
  B.tris += idx.length / 3;
}

/** newell normal of a polygon */
function polyNormal(pts) {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return vnorm([nx, ny, nz]);
}

/**
 * poly(B, key, pts, opts) — flat convex polygon (counter-clockwise seen from its front), fan
 * triangulated, planar uvs in metres / `tile` (default 2 m). opts {col, glow, tile, double}.
 */
export function poly(B, key, pts, opts) {
  if (B.dry || pts.length < 3) return;
  const o = opts || {};
  const n = polyNormal(pts);
  const tile = o.tile || 2;
  // planar uv basis: u along the first edge, v = n × u
  const u = vnorm(vsub(pts[1], pts[0]));
  const w = vcross(n, u);
  const UV = pts.map((p) => {
    const d = vsub(p, pts[0]);
    return [vdot(d, u) / tile, vdot(d, w) / tile];
  });
  const N = pts.map(() => n);
  const idx = [];
  for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
  emit(B, key, pts, N, UV, idx, o.col, o.glow);
  if (o.double) {
    const nb = [-n[0], -n[1], -n[2]];
    const idxB = [];
    for (let i = 1; i < pts.length - 1; i++) idxB.push(0, i + 1, i);
    emit(B, key, pts, pts.map(() => nb), UV, idxB, o.col, o.glow);
  }
}

/** quad4(B, key, p0, p1, p2, p3, opts) — flat quad (counter-clockwise) */
export function quad4(B, key, p0, p1, p2, p3, opts) {
  poly(B, key, [p0, p1, p2, p3], opts);
}

/**
 * basis(yaw, pitch) → [ax, ay, az]: unit axes of a frame turned by yaw about +y (yaw 0: az = +z)
 * then pitched (positive pitch lifts az upwards).
 */
export function basis(yaw, pitch) {
  const sy = Math.sin(yaw || 0);
  const cy = Math.cos(yaw || 0);
  const sp = Math.sin(pitch || 0);
  const cp = Math.cos(pitch || 0);
  return [[cy, 0, -sy], [-sy * sp, cp, -cy * sp], [sy * cp, sp, cy * cp]];
}

const FACE_DEF = [
  // [axis sign, corner order] faces of an oriented box: +x, -x, +y, -y, +z, -z
  ['e', 0, 1], ['w', 0, -1], ['t', 1, 1], ['b', 1, -1], ['s', 2, 1], ['n', 2, -1],
];

/**
 * obox(B, key, c, axes, hx, hy, hz, opts) — oriented box centred at c with unit axes
 * [ax, ay, az] (see basis); faces subset via opts.faces ('ewtbsn', default all but bottom).
 */
export function obox(B, key, c, axes, hx, hy, hz, opts) {
  if (B.dry) return;
  const o = opts || {};
  const faces = o.faces || 'ewtsn';
  const tile = o.tile || 0;
  const H = [hx, hy, hz];
  const P = [];
  const N = [];
  const UV = [];
  const idx = [];
  for (const [f, a, sg] of FACE_DEF) {
    if (faces.indexOf(f) < 0) continue;
    const n = axes[a];
    const u = axes[(a + 1) % 3];
    const v = axes[(a + 2) % 3];
    const hu = H[(a + 1) % 3];
    const hv = H[(a + 2) % 3];
    const cn = vadd(c, vmul(n, sg * H[a]));
    const nn = vmul(n, sg);
    const b0 = P.length;
    // corners: counter-clockwise seen from the face side
    const cs = sg > 0 ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[-1, -1], [-1, 1], [1, 1], [1, -1]];
    for (const [su, sv] of cs) {
      P.push(vadd(cn, vadd(vmul(u, su * hu), vmul(v, sv * hv))));
      N.push(nn);
      UV.push(tile ? [(su * hu) / tile, (sv * hv) / tile] : [(su + 1) * 0.5, (sv + 1) * 0.5]);
    }
    idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
  }
  emit(B, key, P, N, UV, idx, o.col, o.glow);
}

/** boxYP(B, key, x, y, z, hx, hy, hz, yaw, pitch, opts) — oriented box from yaw / pitch */
export function boxYP(B, key, x, y, z, hx, hy, hz, yaw, pitch, opts) {
  obox(B, key, [x, y, z], basis(yaw, pitch), hx, hy, hz, opts);
}

/**
 * beam(B, key, p0, p1, w, h, opts) — square-section member from p0 to p1 (width w, height h);
 * the cross-section keeps "up" towards +y unless the member is vertical. opts like obox.
 */
export function beam(B, key, p0, p1, w, h, opts) {
  if (B.dry) return;
  const d = vsub(p1, p0);
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-4) return;
  const az = vmul(d, 1 / len);
  let up = Math.abs(az[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const ax = vnorm(vcross(up, az));
  const ay = vcross(az, ax);
  const c = vlerp(p0, p1, 0.5);
  obox(B, key, c, [ax, ay, az], w * 0.5, (h || w) * 0.5, len * 0.5, Object.assign({ faces: 'ewtbsn' }, opts || {}));
}

/**
 * tube(B, key, pts, r, opts) — round tube along a polyline (rails, rims, pipes, cables).
 * opts {segs (6), col, glow, closed (loop), cap}. Smooth normals around the tube.
 */
export function tube(B, key, pts, r, opts) {
  if (B.dry || pts.length < 2) return;
  const o = opts || {};
  const segs = o.segs || 6;
  const closed = !!o.closed;
  const n = pts.length;
  const P = [];
  const N = [];
  const UV = [];
  const idx = [];
  let prevX = null;
  for (let i = 0; i < n; i++) {
    const a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const t = vnorm(vsub(b, a));
    let up = prevX ? vcross(t, prevX) : Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const x = vnorm(vcross(up, t));
    const y = vcross(t, x);
    prevX = x;
    for (let k = 0; k <= segs; k++) {
      const ang = (k / segs) * Math.PI * 2;
      const nn = vadd(vmul(x, Math.cos(ang)), vmul(y, Math.sin(ang)));
      P.push(vadd(pts[i], vmul(nn, r)));
      N.push(nn);
      UV.push([k / segs, i]);
    }
  }
  const rows = closed ? n : n - 1;
  const ring = segs + 1;
  for (let i = 0; i < rows; i++) {
    const i0 = i * ring;
    const i1 = ((i + 1) % n) * ring;
    for (let k = 0; k < segs; k++) idx.push(i0 + k, i1 + k, i1 + k + 1, i0 + k, i1 + k + 1, i0 + k + 1);
  }
  emit(B, key, P, N, UV, idx, o.col, o.glow);
}

/**
 * lathe(B, key, x, y, z, profile, opts) — solid of revolution about the vertical axis at
 * (x, z): profile [[r, y], ...] bottom → top (y relative to `y`). opts {segs (16), col, glow,
 * flat (faceted normals), a0, a1 (partial sweep, radians), capTop, capBottom, tile}.
 */
export function lathe(B, key, x, y, z, profile, opts) {
  if (B.dry || profile.length < 2) return;
  const o = opts || {};
  const segs = o.segs || 16;
  const a0 = o.a0 || 0;
  const a1 = o.a1 !== undefined ? o.a1 : Math.PI * 2;
  const m = profile.length;
  const P = [];
  const N = [];
  const UV = [];
  const idx = [];
  // profile normals (2D): perpendicular to the averaged tangent
  const pn = [];
  for (let j = 0; j < m; j++) {
    const a = profile[Math.max(0, j - 1)];
    const b = profile[Math.min(m - 1, j + 1)];
    const dr = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dr, dy) || 1;
    pn.push([dy / l, -dr / l]);
  }
  let vAcc = 0;
  const vs = [0];
  for (let j = 1; j < m; j++) {
    vAcc += Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]);
    vs.push(vAcc);
  }
  const tile = o.tile || 0;
  if (o.flat) {
    // faceted: every band quad gets its own normal
    for (let j = 0; j < m - 1; j++) {
      for (let i = 0; i < segs; i++) {
        const t0 = a0 + ((a1 - a0) * i) / segs;
        const t1 = a0 + ((a1 - a0) * (i + 1)) / segs;
        const q = [
          [x + Math.sin(t0) * profile[j][0], y + profile[j][1], z + Math.cos(t0) * profile[j][0]],
          [x + Math.sin(t1) * profile[j][0], y + profile[j][1], z + Math.cos(t1) * profile[j][0]],
          [x + Math.sin(t1) * profile[j + 1][0], y + profile[j + 1][1], z + Math.cos(t1) * profile[j + 1][0]],
          [x + Math.sin(t0) * profile[j + 1][0], y + profile[j + 1][1], z + Math.cos(t0) * profile[j + 1][0]],
        ];
        if (profile[j][0] < 1e-4) q.splice(1, 1);
        else if (profile[j + 1][0] < 1e-4) q.splice(2, 1);
        poly(B, key, q, { col: o.col, glow: o.glow, tile: tile || 2 });
      }
    }
  } else {
    for (let i = 0; i <= segs; i++) {
      const t = a0 + ((a1 - a0) * i) / segs;
      const sx = Math.sin(t);
      const cz = Math.cos(t);
      for (let j = 0; j < m; j++) {
        const r = profile[j][0];
        P.push([x + sx * r, y + profile[j][1], z + cz * r]);
        N.push([sx * pn[j][0], pn[j][1], cz * pn[j][0]]);
        UV.push(tile ? [(t * Math.max(0.5, r)) / tile, vs[j] / tile] : [i / segs, vs[j] / (vAcc || 1)]);
      }
    }
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < m - 1; j++) {
        const k0 = i * m + j;
        const k1 = (i + 1) * m + j;
        idx.push(k0, k1, k1 + 1, k0, k1 + 1, k0 + 1);
      }
    }
    emit(B, key, P, N, UV, idx, o.col, o.glow);
  }
  if (o.capTop && profile[m - 1][0] > 1e-4) disc(B, key, x, y + profile[m - 1][1], z, profile[m - 1][0], segs, 1, o);
  if (o.capBottom && profile[0][0] > 1e-4) disc(B, key, x, y + profile[0][1], z, profile[0][0], segs, -1, o);
}

function disc(B, key, x, y, z, r, segs, dir, o) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const t = (i / segs) * Math.PI * 2 * dir;
    pts.push([x + Math.sin(t) * r, y, z + Math.cos(t) * r]);
  }
  poly(B, key, pts, { col: o.col, glow: o.glow, tile: o.tile || 2 });
}

/** dome(B, key, x, y, z, r, opts) — hemisphere (or cap down to `opts.phi` from the top) */
export function dome(B, key, x, y, z, r, opts) {
  const o = opts || {};
  const rings = o.rings || 8;
  const phiMax = o.phi || Math.PI / 2;
  const prof = [];
  for (let j = 0; j <= rings; j++) {
    const ph = phiMax - (phiMax * j) / rings; // from the rim to the top
    prof.push([Math.sin(ph) * r, Math.cos(ph) * r - Math.cos(phiMax) * r]);
  }
  prof[prof.length - 1][0] = 0;
  lathe(B, key, x, y, z, prof, o);
}

/**
 * jroof(B, key, x0, z0, x1, z1, y, h, opts) — Japanese hip roof over the rectangle with curved
 * (sagging) slopes and upswept corners; ridge along the longer side. opts {over (eave
 * overhang, 1.2), lift (corner upsweep, 0.5), sag (0.25), ridge (ridge length / long side,
 * 0.5), col, under (underside colour), thick (eave fascia, 0.25), steps (6)}.
 */
export function jroof(B, key, x0, z0, x1, z1, y, h, opts) {
  if (B.dry) return;
  const o = opts || {};
  const ov = o.over !== undefined ? o.over : 1.2;
  const lift = o.lift !== undefined ? o.lift : 0.5;
  const sag = o.sag !== undefined ? o.sag : 0.25;
  const steps = o.steps || 6;
  const th = o.thick !== undefined ? o.thick : 0.25;
  const ex0 = x0 - ov;
  const ex1 = x1 + ov;
  const ez0 = z0 - ov;
  const ez1 = z1 + ov;
  const cx = (ex0 + ex1) * 0.5;
  const cz = (ez0 + ez1) * 0.5;
  const alongX = ex1 - ex0 >= ez1 - ez0;
  const half = alongX ? (ez1 - ez0) * 0.5 : (ex1 - ex0) * 0.5;
  const longHalf = alongX ? (ex1 - ex0) * 0.5 : (ez1 - ez0) * 0.5;
  const rl = Math.max(0, Math.min(longHalf - half * 0.4, longHalf * (o.ridge !== undefined ? o.ridge : 0.5)));
  // ridge end points (lot frame)
  const R0 = alongX ? [cx - rl, y + h, cz] : [cx, y + h, cz - rl];
  const R1 = alongX ? [cx + rl, y + h, cz] : [cx, y + h, cz + rl];
  const E = [[ex0, ez1], [ex1, ez1], [ex1, ez0], [ex0, ez0]]; // eave corners SW, SE, NE, NW (+z = s)
  // four slopes: each from an eave edge (Ea → Eb) up to its ridge edge (Ra → Rb)
  const slopes = alongX
    ? [[E[0], E[1], R0, R1], [E[1], E[2], R1, R1], [E[2], E[3], R1, R0], [E[3], E[0], R0, R0]]
    : [[E[0], E[1], R1, R1], [E[1], E[2], R1, R0], [E[2], E[3], R0, R0], [E[3], E[0], R0, R1]];
  const cs = o.col || WHITE;
  const nu = 6;
  for (const [ea, eb, ra, rb] of slopes) {
    const grid = [];
    for (let j = 0; j <= steps; j++) {
      const v = j / steps;
      // concave profile: height rises slowly near the eave, steeply near the ridge
      const vy = Math.pow(v, 1 + sag * 2);
      const row = [];
      for (let i = 0; i <= nu; i++) {
        const u = i / nu;
        const ex = ea[0] + (eb[0] - ea[0]) * u;
        const ez = ea[1] + (eb[1] - ea[1]) * u;
        const rx = ra[0] + (rb[0] - ra[0]) * u;
        const rz = ra[2] + (rb[2] - ra[2]) * u;
        const corner = Math.pow(Math.abs(2 * u - 1), 4) * (1 - v) * (1 - v);
        row.push([ex + (rx - ex) * v, y + (h * vy) + lift * corner, ez + (rz - ez) * v]);
      }
      grid.push(row);
    }
    surface(B, key, grid, { col: cs, tile: o.tile || 1.2 });
    if (th > 0) {
      // eave fascia + underside strip
      const edge = grid[0];
      const P = [];
      for (let i = 0; i < edge.length; i++) P.push(edge[i]);
      const strip = [P, P.map((p) => [p[0], p[1] - th, p[2]])];
      surface(B, key, [strip[1], strip[0]], { col: o.edge || cs, tile: 1 });
      // underside: from the drop edge inwards (towards the wall line)
      const inner = P.map((p, i) => {
        const g1 = grid[1][i];
        return [p[0] + (g1[0] - p[0]) * 1.6, p[1] - th + (g1[1] - p[1]) * 1.6, p[2] + (g1[2] - p[2]) * 1.6];
      });
      surface(B, key, [inner, strip[1]], { col: o.under || cs, tile: 1 });
    }
  }
  // ridge cap
  if (rl > 0) beam(B, key, [R0[0], R0[1] + 0.08, R0[2]], [R1[0], R1[1] + 0.08, R1[2]], 0.45, 0.35, { col: o.ridgeCol || cs });
}

/**
 * surface(B, key, grid, opts) — smooth quad grid grid[row][col] of lot-frame points; normals
 * from neighbours (front = counter-clockwise from row 0 → row 1, col 0 → col 1 seen from above).
 */
export function surface(B, key, grid, opts) {
  if (B.dry) return;
  const o = opts || {};
  const rows = grid.length;
  const cols = grid[0].length;
  const P = [];
  const N = [];
  const UV = [];
  const idx = [];
  const tile = o.tile || 2;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = grid[j][i];
      const du = vsub(grid[j][Math.min(cols - 1, i + 1)], grid[j][Math.max(0, i - 1)]);
      const dv = vsub(grid[Math.min(rows - 1, j + 1)][i], grid[Math.max(0, j - 1)][i]);
      let n = vcross(du, dv);
      if (Math.hypot(n[0], n[1], n[2]) < 1e-9) n = [0, 1, 0];
      N.push(vnorm(n));
      P.push(p);
      UV.push([(i * (Math.hypot(du[0], du[1], du[2]) * 0.5 || 1)) / tile, (j * (Math.hypot(dv[0], dv[1], dv[2]) * 0.5 || 1)) / tile]);
    }
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  emit(B, key, P, N, UV, idx, o.col, o.glow);
  if (o.double) {
    const idxB = [];
    for (let k = 0; k < idx.length; k += 3) idxB.push(idx[k], idx[k + 2], idx[k + 1]);
    emit(B, key, P, N.map((n) => [-n[0], -n[1], -n[2]]), UV, idxB, o.col, o.glow);
  }
}

/**
 * gable(B, key, x0, z0, x1, z1, y, h, opts) — straight pitched roof, ridge along x (or z with
 * opts.alongZ), overhang `over`, optional gable end walls (`ends`: bucket key) and thickness.
 */
export function gable(B, key, x0, z0, x1, z1, y, h, opts) {
  if (B.dry) return;
  const o = opts || {};
  const ov = o.over !== undefined ? o.over : 0.5;
  const c = o.col || WHITE;
  if (!o.alongZ) {
    const zm = (z0 + z1) * 0.5;
    const ax = x0 - ov;
    const bx = x1 + ov;
    const ezS = z1 + ov;
    const ezN = z0 - ov;
    const k = h / ((z1 - z0) * 0.5);
    const yS = y - ov * k;
    poly(B, key, [[ax, yS, ezS], [bx, yS, ezS], [bx, y + h, zm], [ax, y + h, zm]], { col: c, tile: o.tile || 2 });
    poly(B, key, [[bx, yS, ezN], [ax, yS, ezN], [ax, y + h, zm], [bx, y + h, zm]], { col: c, tile: o.tile || 2 });
    poly(B, key, [[ax, yS - 0.12, ezS], [ax, y + h - 0.12, zm], [bx, y + h - 0.12, zm], [bx, yS - 0.12, ezS]], { col: o.under || c });
    poly(B, key, [[bx, yS - 0.12, ezN], [bx, y + h - 0.12, zm], [ax, y + h - 0.12, zm], [ax, yS - 0.12, ezN]], { col: o.under || c });
    if (o.ends) {
      poly(B, o.ends, [[x1, y, z1], [x1, y, z0], [x1, y + h, zm]], { col: o.endCol || c, tile: 2 });
      poly(B, o.ends, [[x0, y, z0], [x0, y, z1], [x0, y + h, zm]], { col: o.endCol || c, tile: 2 });
    }
  } else {
    const xm = (x0 + x1) * 0.5;
    const az = z0 - ov;
    const bz = z1 + ov;
    const exE = x1 + ov;
    const exW = x0 - ov;
    const k = h / ((x1 - x0) * 0.5);
    const yE = y - ov * k;
    poly(B, key, [[exE, yE, bz], [exE, yE, az], [xm, y + h, az], [xm, y + h, bz]], { col: c, tile: o.tile || 2 });
    poly(B, key, [[exW, yE, az], [exW, yE, bz], [xm, y + h, bz], [xm, y + h, az]], { col: c, tile: o.tile || 2 });
    poly(B, key, [[exE, yE - 0.12, bz], [xm, y + h - 0.12, bz], [xm, y + h - 0.12, az], [exE, yE - 0.12, az]], { col: o.under || c });
    poly(B, key, [[exW, yE - 0.12, az], [xm, y + h - 0.12, az], [xm, y + h - 0.12, bz], [exW, yE - 0.12, bz]], { col: o.under || c });
    if (o.ends) {
      poly(B, o.ends, [[x0, y, z1], [x1, y, z1], [xm, y + h, z1]], { col: o.endCol || c, tile: 2 });
      poly(B, o.ends, [[x1, y, z0], [x0, y, z0], [xm, y + h, z0]], { col: o.endCol || c, tile: 2 });
    }
  }
}

/**
 * vault(B, key, x0, x1, z0, z1, y, rise, opts) — barrel roof spanning x (hangars, quonsets),
 * running along z; opts {segs (10), ends: key (fill the arch ends), endCol, col, inner}.
 */
export function vault(B, key, x0, x1, z0, z1, y, rise, opts) {
  if (B.dry) return;
  const o = opts || {};
  const segs = o.segs || 10;
  const hw = (x1 - x0) * 0.5;
  const xm = (x0 + x1) * 0.5;
  // circular arc through (x0, y), (xm, y + rise), (x1, y)
  const R = (hw * hw + rise * rise) / (2 * rise);
  const yc = y + rise - R;
  const th = Math.asin(Math.min(1, hw / R));
  const arc = [];
  for (let i = 0; i <= segs; i++) {
    const a = -th + (2 * th * i) / segs;
    arc.push([xm + Math.sin(a) * R, yc + Math.cos(a) * R, Math.sin(a), Math.cos(a)]);
  }
  const P = [];
  const N = [];
  const UV = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const [ax, ay, nx, ny] = arc[i];
    P.push([ax, ay, z1], [ax, ay, z0]);
    N.push([nx, ny, 0], [nx, ny, 0]);
    UV.push([(i * R * 2 * th) / segs / 2, z1 / 2], [(i * R * 2 * th) / segs / 2, z0 / 2]);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    // outer face (seen from above / outside): counter-clockwise
    idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
  }
  emit(B, key, P, N, UV, idx, o.col, o.glow);
  if (o.inner) {
    const idxB = [];
    for (let k = 0; k < idx.length; k += 3) idxB.push(idx[k], idx[k + 2], idx[k + 1]);
    emit(B, key, P, N.map((n) => [-n[0], -n[1], -n[2]]), UV, idxB, o.inner, 0);
  }
  if (o.ends) {
    for (const [zz, sg] of [[z1, 1], [z0, -1]]) {
      const pts = arc.map((a) => [a[0], a[1], zz]);
      const fan = sg > 0 ? pts.slice().reverse() : pts;
      poly(B, o.ends, fan, { col: o.endCol || o.col, tile: 3 });
    }
  }
}

// ---- colliders -------------------------------------------------------------------------------------

/** quaternion [x, y, z, w] of basis(yaw, pitch) (rotation Ry(yaw) · Rx(−pitch)) */
export function quatYP(yaw, pitch) {
  const hy = (yaw || 0) * 0.5;
  const hp = -(pitch || 0) * 0.5;
  const sy = Math.sin(hy);
  const cy = Math.cos(hy);
  const sp = Math.sin(hp);
  const cp = Math.cos(hp);
  // q = qY * qX
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}

/**
 * collideO(B, x, y, z, hx, hy, hz, yaw, pitch, extra) — oriented cuboid collider (centre in
 * the current frame, half extents along the basis(yaw, pitch) axes).
 */
export function collideO(B, x, y, z, hx, hy, hz, yaw, pitch, extra) {
  const spec = B.collide(x - hx, y - hy, z - hz, x + hx, y + hy, z + hz, extra);
  const q = quatYP(yaw, pitch);
  // B.collide added the sub-frame yaw to spec.yaw: fold everything into q (about y first)
  const ry = spec.yaw || 0;
  if (ry) {
    const s = Math.sin(ry * 0.5);
    const c = Math.cos(ry * 0.5);
    // qR(y) * q
    const [x1, y1, z1, w1] = q;
    q[0] = c * x1 + s * z1;
    q[1] = c * y1 + s * w1;
    q[2] = c * z1 - s * x1;
    q[3] = c * w1 - s * y1;
  }
  spec.yaw = 0;
  spec.q = q;
  return spec;
}

/**
 * ramp(B, key, x0, x1, z0, z1, y0, y1, th, opts) — slab rising along +z from (z0, y0) to
 * (z1, y1) between x0..x1 (top surface), thickness th, with a matching tilted collider.
 * opts {col, tile, sides (side faces, true), collide (true), extra}.
 */
export function ramp(B, key, x0, x1, z0, z1, y0, y1, th, opts) {
  const o = opts || {};
  const len = Math.hypot(z1 - z0, y1 - y0);
  const pitch = Math.atan2(y1 - y0, z1 - z0);
  const ax = basis(0, pitch);
  const cxm = (x0 + x1) * 0.5;
  const cym = (y0 + y1) * 0.5;
  const czm = (z0 + z1) * 0.5;
  // centre of the slab: the top surface passes through the given line
  const c = vsub([cxm, cym, czm], vmul(ax[1], th * 0.5));
  if (!B.dry) obox(B, key, c, ax, (x1 - x0) * 0.5, th * 0.5, len * 0.5, { col: o.col, tile: o.tile || 2, faces: o.sides === false ? 'tsn' : 'ewtbsn' });
  if (o.collide !== false) return collideO(B, c[0], c[1], c[2], (x1 - x0) * 0.5, th * 0.5, len * 0.5, 0, pitch, o.extra);
  return null;
}

/**
 * stairs(B, key, x0, x1, z0, z1, y0, y1, opts) — flight of steps climbing along −z from
 * (z1, y0) to (z0, y1); visual treads / risers, one smooth sloped collider (walkable, no
 * snagging) plus a solid block under it. opts {col, n (count), stringer, rails: key}.
 */
export function stairs(B, key, x0, x1, z0, z1, y0, y1, opts) {
  const o = opts || {};
  const rise = y1 - y0;
  const run = z1 - z0;
  const n = o.n || Math.max(2, Math.round(rise / 0.17));
  const rh = rise / n;
  const rd = run / n;
  if (!B.dry) {
    for (let i = 0; i < n; i++) {
      const za = z1 - i * rd;
      const yb = y0 + (i + 1) * rh;
      B.box(key, x0, o.solid === false ? yb - rh - 0.15 : y0, za - rd, x1, yb, za, { col: o.col, tile: o.tile || 1.5, faces: 'nsewt' });
    }
  }
  // smooth slope collider through the step nosings
  const pitch = Math.atan2(rise, run);
  const len = Math.hypot(rise, run);
  const ax = basis(Math.PI, pitch);
  const c = vsub([(x0 + x1) * 0.5, (y0 + y1) * 0.5 + rh * 0.5, (z0 + z1) * 0.5], vmul(ax[1], 0.2));
  collideO(B, c[0], c[1], c[2], (x1 - x0) * 0.5, 0.2, len * 0.5, Math.PI, pitch);
  return { n, rh, rd };
}

// ---- small furniture ------------------------------------------------------------------------------

/** railing(B, key, pts, h, opts) — handrail along a polyline with posts every ~1.6 m */
export function railing(B, key, pts, h, opts) {
  const o = opts || {};
  const c = o.col;
  const top = pts.map((p) => [p[0], p[1] + h, p[2]]);
  tube(B, key, top, o.r || 0.035, { col: c, segs: 5 });
  if (o.mid !== false) tube(B, key, pts.map((p) => [p[0], p[1] + h * 0.5, p[2]]), (o.r || 0.035) * 0.7, { col: c, segs: 4 });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = Math.max(1, Math.round(l / (o.pitch || 1.6)));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const p = vlerp(a, b, k / n);
      B.box(key, p[0] - 0.03, p[1], p[2] - 0.03, p[0] + 0.03, p[1] + h, p[2] + 0.03, { col: c });
    }
    if (o.collide !== false) {
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[2] + b[2]) * 0.5;
      const my = (a[1] + b[1]) * 0.5;
      collideO(B, mx, my + h * 0.5, mz, 0.06, h * 0.5 + Math.abs(b[1] - a[1]) * 0.5, l * 0.5, Math.atan2(b[0] - a[0], b[2] - a[2]), 0);
    }
  }
}

/** lantern(B, key, glowKey, x, y, z, s, opts) — stone tōrō lantern (lathe + lit fire box) */
export function toro(B, x, y, z, s, opts) {
  const o = opts || {};
  const c = o.col;
  lathe(B, 'concrete', x, y, z, [[0.32 * s, 0], [0.3 * s, 0.12 * s], [0.12 * s, 0.2 * s], [0.1 * s, 0.75 * s], [0.26 * s, 0.82 * s], [0.26 * s, 0.9 * s]], { segs: 6, col: c, capTop: true, flat: true });
  B.box('concrete', x - 0.2 * s, y + 0.9 * s, z - 0.2 * s, x + 0.2 * s, y + 1.05 * s, z + 0.2 * s, { col: c });
  B.box('int_glow', x - 0.14 * s, y + 0.92 * s, z - 0.14 * s, x + 0.14 * s, y + 1.2 * s, z + 0.14 * s, { col: o.light || [1.0, 0.62, 0.3], glow: -2.2 });
  lathe(B, 'concrete', x, y + 1.2 * s, z, [[0.4 * s, 0], [0.38 * s, 0.06 * s], [0.08 * s, 0.24 * s], [0.06 * s, 0.34 * s], [0, 0.4 * s]], { segs: 6, col: c, flat: true, capBottom: true });
}
