// MUGEN CITY — whole-world road distance field for the terrain shader. Beyond the near ring the
// paved ground roads are not geometry at all: the terrain material paints them from this texture
// (R: signed distance to the carriageway edge, G: to the outer sidewalk edge, metres, encoded
// 128 ± d / DMAX · 127). Bilinear filtering of a distance field reconstructs straight edges
// exactly, so a 4 m texel draws crisp 3 m sidewalks and never z-fights or pokes through.

const _q = { d: 0 };

/** which segments the field paints (bridges, dirt tracks and airfield pavements stay geometry) */
export function sdfSegment(seg) {
  return !seg.bridge && seg.type !== 'dirt' && seg.type !== 'runway' && seg.type !== 'taxiway';
}

/** true when the node lies on the ground and touches a painted segment */
export function sdfNode(n, heightAt) {
  // (cached; a junction touching a bridge keeps its own geometry: the terrain under a ground
  // road is flattened to it, so no height query is needed — a cold height tile costs ms)
  if (n._sdf !== undefined) return n._sdf;
  void heightAt;
  let ok = false;
  let deck = false;
  if (n.poly && n.poly.length >= 6) {
    for (let i = 0; i < n.segments.length; i++) {
      if (sdfSegment(n.segments[i])) ok = true;
      if (n.segments[i].bridge) deck = true;
    }
  }
  n._sdf = ok && !deck;
  return n._sdf;
}

/**
 * buildRoadSdf(roads, half, size, heightAt) — generator (yields every few thousand features) →
 * {data: Uint8Array(size² · 2), size, dmax}
 */
export function* buildRoadSdf(roads, half, size, heightAt) {
  const T = (half * 2) / size;
  const dmax = T * 2 + 2;
  const band = T * 2 + 1;
  const data = new Uint8Array(size * size * 2).fill(255);
  const scale = 127 / dmax;
  const write = (i, j, ch, d) => {
    let b = 128 + d * scale;
    b = b < 0 ? 0 : b > 255 ? 255 : b | 0;
    const o = (j * size + i) * 2 + ch;
    if (b < data[o]) data[o] = b;
  };
  const toI = (x) => (x + half) / T - 0.5;
  // capsule / flat-capped box around one centre-line edge
  const edge = (ax, az, bx, bz, h, capA, capB, ch) => {
    const dx = bx - ax;
    const dz = bz - az;
    const L = Math.hypot(dx, dz);
    if (L < 1e-3) return;
    const ux = dx / L;
    const uz = dz / L;
    const r = h + band;
    const i0 = Math.max(0, Math.floor(toI(Math.min(ax, bx) - r)));
    const i1 = Math.min(size - 1, Math.ceil(toI(Math.max(ax, bx) + r)));
    const j0 = Math.max(0, Math.floor(toI(Math.min(az, bz) - r)));
    const j1 = Math.min(size - 1, Math.ceil(toI(Math.max(az, bz) + r)));
    for (let j = j0; j <= j1; j++) {
      const z = -half + (j + 0.5) * T;
      for (let i = i0; i <= i1; i++) {
        const x = -half + (i + 0.5) * T;
        const px = x - ax;
        const pz = z - az;
        const t = px * ux + pz * uz;
        const lat = Math.abs(px * -uz + pz * ux);
        let d;
        if (t < 0) d = capA ? Math.max(-t, lat - h) : Math.hypot(px, pz) - h;
        else if (t > L) d = capB ? Math.max(t - L, lat - h) : Math.hypot(x - bx, z - bz) - h;
        else d = lat - h;
        if (d < band) write(i, j, ch, d);
      }
    }
  };
  // signed distance to a simple polygon (flat [x, z, …]): unsigned distance from each boundary
  // edge within the band into a local buffer, sign from an even-odd scanline fill
  let loc = new Float32Array(4096);
  let ins = new Uint8Array(4096);
  const xs = [];
  const poly = (p, ch) => {
    const n = p.length >> 1;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < n; k++) {
      minX = Math.min(minX, p[k * 2]);
      maxX = Math.max(maxX, p[k * 2]);
      minZ = Math.min(minZ, p[k * 2 + 1]);
      maxZ = Math.max(maxZ, p[k * 2 + 1]);
    }
    const i0 = Math.max(0, Math.floor(toI(minX - band)));
    const i1 = Math.min(size - 1, Math.ceil(toI(maxX + band)));
    const j0 = Math.max(0, Math.floor(toI(minZ - band)));
    const j1 = Math.min(size - 1, Math.ceil(toI(maxZ + band)));
    const w = i1 - i0 + 1;
    const hgt = j1 - j0 + 1;
    if (w <= 0 || hgt <= 0) return;
    if (w * hgt > loc.length) {
      loc = new Float32Array(w * hgt * 2);
      ins = new Uint8Array(w * hgt * 2);
    }
    loc.fill(1e9, 0, w * hgt);
    ins.fill(0, 0, w * hgt);
    // inside: scanline at each texel row centre
    for (let j = j0; j <= j1; j++) {
      const z = -half + (j + 0.5) * T;
      xs.length = 0;
      for (let k = 0, m = n - 1; k < n; m = k++) {
        const az = p[m * 2 + 1];
        const bz = p[k * 2 + 1];
        if (az > z !== bz > z) xs.push(p[m * 2] + ((p[k * 2] - p[m * 2]) * (z - az)) / (bz - az));
      }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const a = Math.max(i0, Math.ceil(toI(xs[q])));
        const b = Math.min(i1, Math.floor(toI(xs[q + 1])));
        for (let i = a; i <= b; i++) ins[(j - j0) * w + (i - i0)] = 1;
      }
    }
    // distance to the boundary edges, within the band
    for (let k = 0, m = n - 1; k < n; m = k++) {
      const ax = p[m * 2];
      const az = p[m * 2 + 1];
      const ex = p[k * 2] - ax;
      const ez = p[k * 2 + 1] - az;
      const l2 = ex * ex + ez * ez || 1e-9;
      const ei0 = Math.max(i0, Math.floor(toI(Math.min(ax, ax + ex) - band)));
      const ei1 = Math.min(i1, Math.ceil(toI(Math.max(ax, ax + ex) + band)));
      const ej0 = Math.max(j0, Math.floor(toI(Math.min(az, az + ez) - band)));
      const ej1 = Math.min(j1, Math.ceil(toI(Math.max(az, az + ez) + band)));
      for (let j = ej0; j <= ej1; j++) {
        const z = -half + (j + 0.5) * T;
        const row = (j - j0) * w - i0;
        for (let i = ei0; i <= ei1; i++) {
          const x = -half + (i + 0.5) * T;
          let t = ((x - ax) * ex + (z - az) * ez) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = ax + ex * t - x;
          const qz = az + ez * t - z;
          const dd = qx * qx + qz * qz;
          if (dd < loc[row + i]) loc[row + i] = dd;
        }
      }
    }
    for (let j = j0; j <= j1; j++) {
      const row = (j - j0) * w - i0;
      for (let i = i0; i <= i1; i++) {
        const inside = ins[row + i] === 1;
        const dd = loc[row + i];
        if (dd >= 1e9) {
          if (inside) write(i, j, ch, -band);
          continue;
        }
        const d = Math.sqrt(dd) * (inside ? -1 : 1);
        if (d < band) write(i, j, ch, d);
      }
    }
  };
  let work = 0;
  for (let si = 0; si < roads.segments.length; si++) {
    const seg = roads.segments[si];
    if (!sdfSegment(seg)) continue;
    const st = seg.strip;
    const outer = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0);
    for (let k = 0; k + 1 < st.length; k++) {
      const a = st[k];
      const b = st[k + 1];
      const capA = k === 0;
      const capB = k === st.length - 2;
      edge(a.x, a.z, b.x, b.z, seg.half, capA, capB, 0);
      edge(a.x, a.z, b.x, b.z, outer, capA, capB, 1);
    }
    work += st.length;
    if (work > 3000) {
      work = 0;
      yield;
    }
  }
  for (let ni = 0; ni < roads.nodes.length; ni++) {
    const n = roads.nodes[ni];
    if (!sdfNode(n, heightAt)) continue;
    poly(n.poly, 0);
    poly(n.poly, 1);
    if (n.corners) for (const c of n.corners) if (c.poly && c.poly.length >= 6) poly(c.poly, 1);
    work += 40;
    if (work > 3000) {
      work = 0;
      yield;
    }
  }
  void _q;
  return { data, size, dmax };
}
