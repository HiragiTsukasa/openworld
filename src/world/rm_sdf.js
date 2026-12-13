// MUGEN CITY — whole-world road distance field for the terrain shader. Beyond the near ring the
// paved ground roads are not geometry at all: the terrain material paints them from this field
// (channel 0: signed distance to the carriageway edge, channel 1: to the outer sidewalk edge,
// metres, encoded 128 ± d / DMAX · 127). Bilinear filtering of a distance field reconstructs
// straight edges exactly as long as the painted strip is wider than about one texel (the distance
// has a kink at the centre line): a 4 m texel draws crisp 6 m streets and 3 m sidewalks and never
// z-fights or pokes through. An 8 m texel cannot hold a 6 m carriageway (it breaks into blobs) and
// bends the outer edge of a 10 m strip by a metre or two. Where memory only allows one 4 m field,
// the sidewalk is therefore stored relative to it (opts.delta): channel 1 − channel 0 is constant
// along a street (minus the sidewalk width), so even 8 m texels reproduce it exactly and the
// shader gets the outer edge as carriageway distance + delta (see roadmesh.js buildSdf).

/** metres of the delta field's byte range: 255 = 0 m (no sidewalk), 0 = −DELTA_RANGE */
export const DELTA_RANGE = 8;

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
 * buildRoadSdf(roads, half, size, heightAt, opts) — generator (yields every few thousand features)
 * → {data, size, dmax, channels}
 *   opts.channel   undefined: both channels interleaved (RG8, data = Uint8Array(size² · 2));
 *                  0 | 1: only that channel (R8, data = Uint8Array(size²))
 *   opts.delta     the sidewalk as channel 1 − channel 0 in metres, encoded 255 + delta /
 *                  DELTA_RANGE · 255 (result.range = DELTA_RANGE); never wider than the widest
 *                  sidewalk nearby, so a point sample of a deep junction corner cannot bulge the
 *                  pavement around it. true: that channel alone (R8); 'rg': RG8 with channel 0
 *                  (the carriageway distance, as above) in R and the delta in G
 *   opts.minHalf   minimal painted carriageway half width in metres (0: the real width). A field
 *                  whose texel is wider than the street paints it at this width, so it stays one
 *                  continuous strip; where the segment has a sidewalk its outer edge keeps at
 *                  least 1.5 m beyond the widened carriageway.
 * The values of a channel do not depend on which other channel is built in the same pass.
 */
export function* buildRoadSdf(roads, half, size, heightAt, opts) {
  const delta = !!(opts && opts.delta);
  const pack = delta && opts.delta === 'rg';
  const only = !delta && opts && (opts.channel === 0 || opts.channel === 1) ? opts.channel : -1;
  const minHalf = (opts && opts.minHalf) || 0;
  const T = (half * 2) / size;
  const dmax = T * 2 + 2;
  const band = T * 2 + 1;
  const stride = only < 0 ? 2 : 1;
  // byte offset of each channel inside a texel (-1: not built)
  const o0 = only === 1 ? -1 : 0;
  const o1 = only === 0 ? -1 : only === 1 ? 0 : 1;
  // delta: both distances at 1 / 64 m in an Int16 scratch grid, plus the widest sidewalk (1 / 16 m)
  // of the segments within the band of each texel
  const FARQ = 32767;
  const data = delta ? new Int16Array(size * size * 2).fill(FARQ) : new Uint8Array(size * size * stride).fill(255);
  const wide = delta ? new Uint8Array(size * size) : null;
  const scale = 127 / dmax;
  const put = delta
    ? (o, d) => {
        const v = Math.round(d * 64);
        if (v < data[o]) data[o] = v;
      }
    : (o, d) => {
        let b = 128 + d * scale;
        b = b < 0 ? 0 : b > 255 ? 255 : b | 0;
        if (b < data[o]) data[o] = b;
      };
  const toI = (x) => (x + half) / T - 0.5;
  // capsule / flat-capped box around one centre-line edge: h0 / h1 = half widths of the two
  // channels (h0 <= h1; a channel that is not built is skipped). One pass computes the geometry
  // of a texel once for both channels.
  const edge = (ax, az, bx, bz, capA, capB, h0, h1) => {
    const dx = bx - ax;
    const dz = bz - az;
    const L = Math.hypot(dx, dz);
    if (L < 1e-3) return;
    const ux = dx / L;
    const uz = dz / L;
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const minZ = Math.min(az, bz);
    const maxZ = Math.max(az, bz);
    // loop box: the wider channel that is built
    const hm = o1 >= 0 ? h1 : h0;
    const r = hm + band;
    const i0 = Math.max(0, Math.floor(toI(minX - r)));
    const i1 = Math.min(size - 1, Math.ceil(toI(maxX + r)));
    const j0 = Math.max(0, Math.floor(toI(minZ - r)));
    const j1 = Math.min(size - 1, Math.ceil(toI(maxZ + r)));
    // channel 0 keeps its own (smaller) texel box when both are built
    const both = o0 >= 0 && o1 >= 0;
    let a0 = i0;
    let a1 = i1;
    let b0 = j0;
    let b1 = j1;
    if (both && h0 < h1) {
      const r0 = h0 + band;
      a0 = Math.max(0, Math.floor(toI(minX - r0)));
      a1 = Math.min(size - 1, Math.ceil(toI(maxX + r0)));
      b0 = Math.max(0, Math.floor(toI(minZ - r0)));
      b1 = Math.min(size - 1, Math.ceil(toI(maxZ + r0)));
    }
    const wq = Math.min(255, Math.round((h1 - h0) * 16));
    // round ends: nothing is written at or beyond r (a hair of slack: the exact test follows)
    const rr = r * r * 1.000001;
    for (let j = j0; j <= j1; j++) {
      const z = -half + (j + 0.5) * T;
      const pz = z - az;
      const row0 = both ? j >= b0 && j <= b1 : o0 >= 0;
      let o = (j * size + i0) * stride;
      for (let i = i0; i <= i1; i++, o += stride) {
        const x = -half + (i + 0.5) * T;
        const px = x - ax;
        const t = px * ux + pz * uz;
        const lat = Math.abs(px * -uz + pz * ux);
        // d(channel) = max(m, s - h): m = distance beyond a flat cap, s = lateral / end distance
        let m = -Infinity;
        let s = lat;
        if (t < 0) {
          if (capA) {
            m = -t;
            if (m >= band || lat - hm >= band) continue;
          } else {
            const dd = px * px + pz * pz;
            if (dd >= rr) continue;
            s = Math.sqrt(dd);
          }
        } else if (t > L) {
          if (capB) {
            m = t - L;
            if (m >= band || lat - hm >= band) continue;
          } else {
            const qx = x - bx;
            const qz = z - bz;
            const dd = qx * qx + qz * qz;
            if (dd >= rr) continue;
            s = Math.sqrt(dd);
          }
        } else if (lat - hm >= band) continue;
        if (row0 && i >= a0 && i <= a1) {
          const d = Math.max(m, s - h0);
          if (d < band) put(o + o0, d);
        }
        if (o1 >= 0) {
          const d = Math.max(m, s - h1);
          if (d < band) {
            put(o + o1, d);
            if (wide !== null && wide[o >> 1] < wq) wide[o >> 1] = wq;
          }
        }
      }
    }
  };
  // signed distance to a simple polygon (flat [x, z, …]) grown by `grow` metres: unsigned distance
  // from each boundary edge within the band into a local buffer, sign from an even-odd scanline
  // fill; written to channel 0 and / or 1
  let loc = new Float32Array(4096);
  let ins = new Uint8Array(4096);
  const xs = [];
  const poly = (p, c0, c1, grow) => {
    if (!c0 && !c1) return;
    const n = p.length >> 1;
    const bnd = band + grow;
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
    const i0 = Math.max(0, Math.floor(toI(minX - bnd)));
    const i1 = Math.min(size - 1, Math.ceil(toI(maxX + bnd)));
    const j0 = Math.max(0, Math.floor(toI(minZ - bnd)));
    const j1 = Math.min(size - 1, Math.ceil(toI(maxZ + bnd)));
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
      const ei0 = Math.max(i0, Math.floor(toI(Math.min(ax, ax + ex) - bnd)));
      const ei1 = Math.min(i1, Math.ceil(toI(Math.max(ax, ax + ex) + bnd)));
      const ej0 = Math.max(j0, Math.floor(toI(Math.min(az, az + ez) - bnd)));
      const ej1 = Math.min(j1, Math.ceil(toI(Math.max(az, az + ez) + bnd)));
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
      let o = (j * size + i0) * stride;
      for (let i = i0; i <= i1; i++, o += stride) {
        const inside = ins[row + i] === 1;
        const dd = loc[row + i];
        let d;
        if (dd >= 1e9) {
          if (!inside) continue;
          d = -band;
        } else {
          d = Math.sqrt(dd) * (inside ? -1 : 1) - grow;
          if (!(d < band)) continue;
        }
        if (c0) put(o + o0, d);
        if (c1) put(o + o1, d);
      }
    }
  };
  const c0 = o0 >= 0;
  const c1 = o1 >= 0;
  let work = 0;
  for (let si = 0; si < roads.segments.length; si++) {
    const seg = roads.segments[si];
    if (!sdfSegment(seg)) continue;
    const st = seg.strip;
    let h0 = seg.half;
    let outer = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0);
    if (h0 < minHalf) {
      h0 = minHalf;
      outer = Math.max(outer, seg.sidewalk ? h0 + 1.5 : h0);
    }
    for (let k = 0; k + 1 < st.length; k++) {
      const a = st[k];
      const b = st[k + 1];
      edge(a.x, a.z, b.x, b.z, k === 0, k === st.length - 2, h0, outer);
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
    // a junction of streets that are all painted wider grows with them
    let grow = 0;
    if (minHalf > 0) {
      let hmax = 0;
      for (let i = 0; i < n.segments.length; i++) if (sdfSegment(n.segments[i])) hmax = Math.max(hmax, n.segments[i].half || 0);
      grow = Math.max(0, minHalf - hmax);
    }
    poly(n.poly, c0, c1, grow);
    if (c1 && n.corners) for (const c of n.corners) if (c.poly && c.poly.length >= 6) poly(c.poly, false, true, grow);
    work += 40;
    if (work > 3000) {
      work = 0;
      yield;
    }
  }
  if (delta) {
    const n = size * size;
    const out = new Uint8Array(pack ? n * 2 : n);
    const k = 255 / (DELTA_RANGE * 64);
    const bq = Math.round(band * 64);
    for (let i = 0; i < n; i++) {
      const v0 = data[i * 2];
      const v1 = data[i * 2 + 1];
      let b = 255;
      if (v1 !== FARQ) {
        // (beyond the band of the carriageway the difference only matters far outside the kerb)
        const dq = Math.max(v1 - Math.min(v0, bq), -wide[i] * 4);
        b = dq >= 0 ? 255 : Math.max(0, Math.round(255 + dq * k));
      }
      if (pack) {
        let r = 255;
        if (v0 !== FARQ) {
          r = 128 + (v0 / 64) * scale;
          r = r < 0 ? 0 : r > 255 ? 255 : r | 0;
        }
        out[i * 2] = r;
        out[i * 2 + 1] = b;
      } else out[i] = b;
    }
    return { data: out, size, dmax, channels: pack ? 2 : 1, delta: true, range: DELTA_RANGE };
  }
  return { data, size, dmax, channels: stride };
}
