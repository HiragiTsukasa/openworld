// MUGEN CITY — transit helpers (module traffic): 3D polylines with arc-length sampling, corner
// filleting, speed profiles, and the shared nav-light sprite pool used by trains, aircraft and
// boats (one additive THREE.Points draw call for every navigation / beacon / strobe light).
//
// Nothing here allocates per frame: paths are built once, NavLights writes into fixed buffers.

import * as THREE from 'three';
import { G } from '../core/game.js';

// ---------------------------------------------------------------------------------------------
// Path3: polyline with cumulative length
// ---------------------------------------------------------------------------------------------

export class Path3 {
  /** @param {Array<{x:number,y:number,z:number}>} pts  @param {boolean} [loop] */
  constructor(pts, loop) {
    const n = pts.length;
    this.loop = !!loop;
    const m = this.loop ? n + 1 : n;
    this.n = m;
    this.x = new Float32Array(m);
    this.y = new Float32Array(m);
    this.z = new Float32Array(m);
    this.cum = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      const p = pts[i % n];
      this.x[i] = p.x;
      this.y[i] = p.y;
      this.z[i] = p.z;
      if (i) this.cum[i] = this.cum[i - 1] + Math.hypot(p.x - this.x[i - 1], p.y - this.y[i - 1], p.z - this.z[i - 1]);
    }
    this.length = this.cum[m - 1] || 0;
    this._hint = 0;
  }

  _seg(s) {
    const c = this.cum;
    const n = this.n;
    let i = this._hint;
    if (i >= n - 1) i = n - 2;
    if (i < 0) i = 0;
    if (s < c[i]) {
      while (i > 0 && s < c[i]) i--;
    } else {
      while (i < n - 2 && s > c[i + 1]) i++;
    }
    this._hint = i;
    return i;
  }

  /** wraps (loop) or clamps s */
  norm(s) {
    const L = this.length;
    if (this.loop && L > 0) {
      s %= L;
      if (s < 0) s += L;
      return s;
    }
    return s < 0 ? 0 : s > L ? L : s;
  }

  /** sample(s, out) → out {x,y,z, dx,dy,dz (unit tangent), yaw, pitch} */
  sample(s, out) {
    s = this.norm(s);
    const i = this._seg(s);
    const c0 = this.cum[i];
    const seg = this.cum[i + 1] - c0 || 1e-6;
    const t = Math.min(1, Math.max(0, (s - c0) / seg));
    const ax = this.x[i];
    const ay = this.y[i];
    const az = this.z[i];
    const bx = this.x[i + 1];
    const by = this.y[i + 1];
    const bz = this.z[i + 1];
    out.x = ax + (bx - ax) * t;
    out.y = ay + (by - ay) * t;
    out.z = az + (bz - az) * t;
    const dx = (bx - ax) / seg;
    const dy = (by - ay) / seg;
    const dz = (bz - az) / seg;
    out.dx = dx;
    out.dy = dy;
    out.dz = dz;
    out.yaw = Math.atan2(dx, dz);
    out.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    return out;
  }

  /** smooth heading: tangent averaged over ±w metres (rail cars, aircraft) */
  heading(s, w, out) {
    this.sample(s - w, _ha);
    this.sample(s + w, _hb);
    const dx = _hb.x - _ha.x;
    const dy = _hb.y - _ha.y;
    const dz = _hb.z - _ha.z;
    out.yaw = Math.atan2(dx, dz);
    out.pitch = Math.atan2(dy, Math.hypot(dx, dz) || 1e-6);
    return out;
  }

  /** signed horizontal curvature (1/m, + = turning right) around s */
  curvature(s, w) {
    this.sample(s - w, _ha);
    const y0 = _ha.yaw;
    this.sample(s + w, _hb);
    let d = _hb.yaw - y0;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return -d / (2 * w);
  }

  /** nearest arc length to (x, z) (coarse scan + refine); → {s, d} */
  nearest(x, z, out) {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < this.n - 1; i++) {
      const ax = this.x[i];
      const az = this.z[i];
      const vx = this.x[i + 1] - ax;
      const vz = this.z[i + 1] - az;
      const L2 = vx * vx + vz * vz || 1e-6;
      let t = ((x - ax) * vx + (z - az) * vz) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + vx * t - x;
      const pz = az + vz * t - z;
      const d = px * px + pz * pz;
      if (d < bd) {
        bd = d;
        best = this.cum[i] + (this.cum[i + 1] - this.cum[i]) * t;
      }
    }
    out.s = best;
    out.d = Math.sqrt(bd);
    return out;
  }
}
const _ha = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };
const _hb = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };

/**
 * fillet(points, radius, {loop, step}) → new points: every corner is replaced by a circular arc
 * (radius limited so neighbouring arcs never overlap). Heights are interpolated linearly.
 */
export function fillet(pts, radius, opts) {
  const o = opts || {};
  const loop = !!o.loop;
  const step = o.step || 4;
  const n = pts.length;
  if (n < 3) return pts.slice();
  const out = [];
  const get = (i) => pts[((i % n) + n) % n];
  const first = loop ? 0 : 1;
  const last = loop ? n : n - 1;
  if (!loop) out.push({ x: pts[0].x, y: pts[0].y, z: pts[0].z });
  for (let i = first; i < last; i++) {
    const a = get(i - 1);
    const b = get(i);
    const c = get(i + 1);
    let ux = a.x - b.x;
    let uz = a.z - b.z;
    let vx = c.x - b.x;
    let vz = c.z - b.z;
    const la = Math.hypot(ux, uz);
    const lc = Math.hypot(vx, vz);
    if (la < 0.01 || lc < 0.01) continue;
    ux /= la;
    uz /= la;
    vx /= lc;
    vz /= lc;
    const cosT = Math.max(-1, Math.min(1, ux * vx + uz * vz));
    const theta = Math.acos(cosT); // angle between the legs (π = straight)
    const turn = Math.PI - theta;
    if (turn < 0.02) {
      out.push({ x: b.x, y: b.y, z: b.z });
      continue;
    }
    const tanHalf = Math.tan(theta / 2);
    let r = radius;
    const dMax = Math.min(la, lc) * 0.48;
    let d = r / tanHalf;
    if (d > dMax) {
      d = dMax;
      r = d * tanHalf;
    }
    // tangent points
    const p0x = b.x + ux * d;
    const p0z = b.z + uz * d;
    const p1x = b.x + vx * d;
    const p1z = b.z + vz * d;
    const ya = b.y + (a.y - b.y) * (d / la);
    const yc = b.y + (c.y - b.y) * (d / lc);
    // centre along the bisector
    let bx = ux + vx;
    let bz = uz + vz;
    const bl = Math.hypot(bx, bz) || 1;
    bx /= bl;
    bz /= bl;
    const h = r / Math.sin(theta / 2);
    const cx = b.x + bx * h;
    const cz = b.z + bz * h;
    const a0 = Math.atan2(p0z - cz, p0x - cx);
    let a1 = Math.atan2(p1z - cz, p1x - cx);
    let da = a1 - a0;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const arcLen = Math.abs(da) * r;
    const k = Math.max(2, Math.ceil(arcLen / step));
    for (let j = 0; j <= k; j++) {
      const t = j / k;
      const ang = a0 + da * t;
      out.push({ x: cx + Math.cos(ang) * r, y: ya + (yc - ya) * t, z: cz + Math.sin(ang) * r });
    }
    void a1;
  }
  if (!loop) out.push({ x: pts[n - 1].x, y: pts[n - 1].y, z: pts[n - 1].z });
  return out;
}

/** resample(points, step, loop) → evenly spaced points (~step m) */
export function resample(pts, step, loop) {
  const p = new Path3(pts, loop);
  const L = p.length;
  const n = Math.max(2, Math.round(L / step));
  const out = [];
  const o = { x: 0, y: 0, z: 0 };
  const m = loop ? n : n + 1;
  for (let i = 0; i < m; i++) {
    p.sample((L * i) / n, o);
    out.push({ x: o.x, y: o.y, z: o.z });
  }
  return out;
}

/** simplify(points, minDist) — drops points closer than minDist to the previous kept one */
export function simplify(pts, minDist) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.z - q.z) >= minDist || i === pts.length - 1) out.push({ x: p.x, y: p.y, z: p.z });
  }
  return out;
}

/**
 * speedProfile(path, step, vMax, aLat, aAcc, aDec, loop) → Float32Array of allowed speeds per
 * `step` metres (curvature limit, then forward / backward acceleration passes).
 */
export function speedProfile(path, step, vMax, aLat, aAcc, aDec) {
  const n = Math.max(2, Math.ceil(path.length / step) + 1);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(path.curvature(i * step, step * 1.5));
    v[i] = k > 1e-5 ? Math.min(vMax, Math.sqrt(aLat / k)) : vMax;
  }
  const passes = path.loop ? 2 : 1;
  for (let p = 0; p < passes; p++) {
    for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] * v[i - 1] + 2 * aAcc * step));
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * aDec * step));
    if (path.loop) {
      v[0] = Math.min(v[0], v[n - 1]);
      v[n - 1] = v[0];
    }
  }
  return v;
}

export function profileAt(prof, step, s) {
  const i = Math.max(0, Math.min(prof.length - 1, Math.round(s / step)));
  return prof[i];
}

// ---------------------------------------------------------------------------------------------
// Nav lights: one Points draw call for every small light (aircraft, boats, trains, cranes)
// ---------------------------------------------------------------------------------------------

const MAX_LIGHTS = 512;

const VERT = `
attribute vec4 aColor;
attribute float aSize;
varying vec4 vColor;
uniform float uScale;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = max(1.0, -mv.z);
  // world size (m) projected, but never smaller than ~2.2 px so lights read from far away
  float px = aSize * uScale / d;
  float minPx = 2.2 + aSize * 0.6;
  gl_PointSize = max(px, minPx);
  float fade = clamp(px / minPx, 0.35, 1.0);
  vColor = vec4(aColor.rgb, aColor.a * fade);
  if (aColor.a <= 0.001) gl_PointSize = 0.0;
}`;

const FRAG = `
varying vec4 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  float core = smoothstep(1.0, 0.0, r);
  float a = core * core * vColor.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor.rgb * a * 3.0, a);
}`;

/**
 * NavLights — pooled glowing point lights. `add(color hex, size m, {blink, phase, day})` → id;
 * `set(id, x, y, z)`; `setOn(id, on)`; `remove(id)`. `update()` once per frame (from transit).
 * blink: 0 steady, 1 beacon (slow red pulse), 2 strobe (double flash).
 */
export const NavLights = {
  points: null,
  geo: null,
  pos: null,
  col: null,
  size: null,
  meta: [], // {used, r, g, b, a, blink, phase, day, on}
  free: [],
  count: 0,
  dirty: false,

  _ensure() {
    if (this.points || !G.scene) return !!this.points;
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_LIGHTS * 3);
    this.col = new Float32Array(MAX_LIGHTS * 4);
    this.size = new Float32Array(MAX_LIGHTS);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    // never culled, never picked: a fixed bounding sphere (no computeBoundingSphere over the
    // parked -1e5 slots) and no raycast
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const pts = new THREE.Points(geo, mat);
    pts.raycast = () => {};
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    pts.layers.set(1);
    pts.layers.enable(0);
    pts.name = 'trf_navlights';
    G.scene.add(pts);
    this.points = pts;
    this.geo = geo;
    return true;
  },

  add(color, size, opts) {
    if (!this._ensure()) return -1;
    const o = opts || {};
    let id = this.free.length ? this.free.pop() : this.meta.length;
    if (id >= MAX_LIGHTS) return -1;
    const c = new THREE.Color(color);
    const m = this.meta[id] || (this.meta[id] = {});
    m.used = true;
    m.r = c.r;
    m.g = c.g;
    m.b = c.b;
    m.blink = o.blink || 0;
    m.phase = o.phase || Math.random();
    m.day = o.day !== undefined ? o.day : m.blink ? 0.7 : 0.18;
    m.on = true;
    m.x = 0;
    m.y = -1e5;
    m.z = 0;
    this.size[id] = size || 0.6;
    if (id + 1 > this.count) this.count = id + 1;
    this.dirty = true;
    return id;
  },

  set(id, x, y, z) {
    if (id < 0) return;
    const m = this.meta[id];
    if (!m) return;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      x = 0;
      y = -1e5;
      z = 0;
    }
    m.x = x;
    m.y = y;
    m.z = z;
  },

  setOn(id, on) {
    if (id < 0 || !this.meta[id]) return;
    this.meta[id].on = !!on;
  },

  remove(id) {
    if (id < 0 || !this.meta[id] || !this.meta[id].used) return;
    this.meta[id].used = false;
    this.free.push(id);
  },

  /** per frame: blink phases, day / night intensity, upload */
  update() {
    if (!this.points) return;
    const t = G.time ? G.time.now : 0;
    const U = G.materials && G.materials.uniforms;
    const night = U && U.uNight ? U.uNight.value : 0.5;
    const cam = G.camera;
    if (cam && G.renderer && G.renderer.height) {
      const fov = (cam.fov || 70) * (Math.PI / 180);
      this.points.material.uniforms.uScale.value = G.renderer.height / (2 * Math.tan(fov / 2)) * (G.renderer.three ? G.renderer.three.getPixelRatio() : 1);
    }
    let hi = 0;
    for (let i = 0; i < this.count; i++) {
      const m = this.meta[i];
      const k = i * 3;
      const c = i * 4;
      if (!m || !m.used || !m.on) {
        this.col[c + 3] = 0;
        this.pos[k + 1] = -1e5;
        continue;
      }
      hi = i + 1;
      let a = m.day + (1 - m.day) * Math.min(1, night * 1.4);
      if (m.blink === 1) {
        const ph = (t * 0.9 + m.phase) % 1;
        a *= ph < 0.18 ? 1 : 0.06;
      } else if (m.blink === 2) {
        const ph = (t * 0.75 + m.phase) % 1;
        a *= ph < 0.05 || (ph > 0.12 && ph < 0.16) ? 1.4 : 0;
      }
      this.pos[k] = m.x;
      this.pos[k + 1] = m.y;
      this.pos[k + 2] = m.z;
      this.col[c] = m.r;
      this.col[c + 1] = m.g;
      this.col[c + 2] = m.b;
      this.col[c + 3] = a;
    }
    this.geo.setDrawRange(0, hi);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    if (this.dirty) {
      this.geo.attributes.aSize.needsUpdate = true;
      this.dirty = false;
    }
  },

  stats() {
    let n = 0;
    for (let i = 0; i < this.count; i++) if (this.meta[i] && this.meta[i].used) n++;
    return n;
  },
};

// ---------------------------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------------------------

/** horizontal distance from the camera (or player) */
export function camDist2(x, z) {
  const c = G.camera;
  const p = c ? c.position : G.player ? G.player.pos : null;
  if (!p) return 0;
  const dx = x - p.x;
  const dz = z - p.z;
  return dx * dx + dz * dz;
}

export function playerPos() {
  return G.player && G.player.pos ? G.player.pos : null;
}

/** euler (yaw, pitch, roll) → quaternion (YXZ order: yaw about Y, then pitch about X (nose up = +), roll about Z) */
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
export function setYPR(obj, yaw, pitch, roll) {
  _e.set(-pitch, yaw, roll, 'YXZ');
  obj.quaternion.setFromEuler(_e);
}

export function quatYPR(q, yaw, pitch, roll) {
  _e.set(-pitch, yaw, roll, 'YXZ');
  return q.setFromEuler(_e);
}

export function disposeObject(obj) {
  if (!obj) return;
  if (obj.parent) obj.parent.remove(obj);
  obj.traverse((o) => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    const m = o.material;
    if (m && m.userData && m.userData.trfOwned) {
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m.dispose();
    }
  });
}
