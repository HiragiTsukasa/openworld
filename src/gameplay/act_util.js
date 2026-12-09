// MUGEN CITY — activities / world events shared helpers (module `missions`, stage 2).
//
// `Session`: one running activity (or world event) and everything it spawned — vehicles, NPCs,
// meshes, entities, markers, blips, emitters, listeners, time-scale requests — removed by
// `cleanup()`. Plus medal / money helpers, extra inline SVG icons and small sound wrappers.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { registerIcon } from '../ui/icons.js';
import { safe, d2, groundY, yen, round100, fmtTime } from './mis_util.js';

export { safe, d2, groundY, yen, round100, fmtTime };

export const MEDAL = ['', 'ブロンズ', 'シルバー', 'ゴールド'];
export const MEDAL_COL = ['#5c6478', '#C98A55', '#C9D3E0', '#FFD23F'];
export const CORAL = '#FF3D71';
export const CYAN = '#2DE2E6';
export const GOLD = '#FFD23F';

// ---- extra icons (added to the ui icon table only when the name is free) --------------------------
const EXTRA_ICONS = {
  fish: '<path d="M3 12c3-4.5 8-6 12-4.5 2 .8 3.6 2.4 4.5 4.5-.9 2.1-2.5 3.7-4.5 4.5C11 18 6 16.5 3 12z"/><path d="M3 12l-1.5-3M3 12l-1.5 3"/><circle cx="15.5" cy="11" r=".9"/>',
  cat: '<path d="M6 10V4l3.2 3h5.6L18 4v6"/><path d="M6 10c-1 1.4-1.4 3-1.4 4.6C4.6 18.4 8 21 12 21s7.4-2.6 7.4-6.4c0-1.6-.4-3.2-1.4-4.6"/><path d="M9.5 13.5h.01M14.5 13.5h.01"/><path d="M12 15.5v1.2M10.5 17.5c.9.5 2.1.5 3 0"/>',
  skydive: '<circle cx="12" cy="4.5" r="2"/><path d="M4 9l5 2h6l5-2"/><path d="M12 11v5l-3 5M12 16l3 5"/>',
  dive: '<path d="M3 15c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"/><path d="M3 20c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"/><path d="M12 3v8M9 8l3 3 3-3"/>',
  chest: '<rect x="3" y="9" width="18" height="11" rx="1.5"/><path d="M3 9c0-3 2-5 5-5h8c3 0 5 2 5 5"/><path d="M3 13h18"/><rect x="10.5" y="11.5" width="3" height="4" rx=".8"/>',
  thumb: '<path d="M7 11v9H4v-9h3zM7 11l4-7c1.4 0 2.3 1 2 2.4L12.5 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7"/>',
  arm: '<path d="M4 20l4-6 3 1 3-4"/><path d="M14 11l2-5 3 1-1 5"/><path d="M8 14l-2-4 3-2"/>',
  meteor: '<circle cx="8" cy="16" r="4"/><path d="M11 13l9-9M13 16l7-5M8 11l5-8"/>',
  ufo: '<ellipse cx="12" cy="12" rx="10" ry="3.5"/><path d="M7 10.5C7 7.5 9.2 5 12 5s5 2.5 5 5.5"/><path d="M8 17l-1.5 3M16 17l1.5 3M12 16v4"/>',
  lantern: '<path d="M9 3h6M12 3v2"/><ellipse cx="12" cy="12" rx="6" ry="7"/><path d="M6 12h12M9 19.5V21h6v-1.5"/>',
  whale: '<path d="M2 13c2-4 7-6 12-5 4 .8 6 3 6 5 0 3-4 5-9 5-4 0-7-1.5-9-5z"/><path d="M20 13l2-4M20 13l2 3"/><path d="M8 7c0-2 1-3 2-3M10 7c.5-1.5 1.6-2.2 2.6-2.2"/>',
};
for (const k in EXTRA_ICONS) registerIcon(k, EXTRA_ICONS[k]); // = G.ui.registerIcon (never overrides)

// ---- sound / feedback -----------------------------------------------------------------------------
export function sfx(name, opts) {
  if (!G.audio || !G.audio.play) return null;
  return safe(() => G.audio.play(name, opts || { volume: 0.7 }), 'sfx');
}

export function toast(text, type, iconName, sub) {
  if (G.ui && G.ui.notify) safe(() => G.ui.notify(text, { type: type || 'info', icon: iconName, sub }), 'notify');
}

export function pay(n, reason) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v > 0 && G.economy && G.economy.add) safe(() => G.economy.add(v, reason || 'activity'), 'pay');
  return v;
}

export function spend(n, reason) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (!v) return true;
  if (!G.economy || !G.economy.spend) return false;
  return !!safe(() => G.economy.spend(v, reason || 'activity'), 'spend');
}

/** rewardFor(minutes, risk) → ¥ through the shared pay scale (fallback ¥15k / min) */
export function reward(minutes, risk) {
  const J = G.economy && G.economy.jobs;
  const r = J && J.rewardFor ? safe(() => J.rewardFor(minutes, { risk: risk || 0 }), 'rewardFor') : null;
  return Number.isFinite(r) && r > 0 ? r : round100(minutes * 15000 * (1 + (risk || 0)));
}

/** medalOf(value, [gold, silver, bronze], lowerIsBetter) → 0..3 */
export function medalOf(v, th, lower) {
  if (!th || !Number.isFinite(v)) return 0;
  for (let m = 3; m >= 1; m--) {
    const t = th[3 - m];
    if (!Number.isFinite(t)) continue;
    if (lower ? v <= t : v >= t) return m;
  }
  return 0;
}

export function playerVehicle() {
  const p = G.player;
  return p && p.vehicle && p.seat === 0 ? p.vehicle : p && p.vehicle && !Number.isFinite(p.seat) ? p.vehicle : null;
}

export function inClass(cls) {
  const v = G.player && G.player.vehicle;
  if (!v || !v.def) return false;
  if (Array.isArray(cls)) return cls.indexOf(v.def.class) >= 0;
  return v.def.class === cls;
}

export function now() {
  return G.time ? G.time.game || G.time.now || 0 : 0;
}

export function rnd(a, b) {
  return a + Math.random() * (b - a);
}

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length) % arr.length];
}

export function hour() {
  return G.time && Number.isFinite(G.time.hour) ? G.time.hour : 12;
}

export function isNight() {
  const h = hour();
  return h >= 19.5 || h < 5;
}

export function weatherName() {
  const w = G.weather;
  return (w && (w.current || w.state || w.name)) || 'clear';
}

export function districtAt(x, z) {
  return G.world && G.world.districtAt ? safe(() => G.world.districtAt(x, z), 'districtAt') : null;
}

// ---- Session: tracked spawns + cleanup ------------------------------------------------------------
let uid = 0;

export class Session {
  constructor(def, opts) {
    this.id = ++uid;
    this.def = def;
    this.opts = opts || {};
    this.t = 0;
    this.data = {};
    this.done = false;
    this.result = null;
    this._v = []; // vehicles
    this._n = []; // npcs
    this._o = []; // Object3D
    this._e = []; // entities
    this._m = []; // marker ids
    this._b = []; // blip ids
    this._f = []; // fx handles (stop())
    this._x = []; // misc disposers
    this._ev = []; // [name, fn]
  }

  vehicle(id, opts) {
    const V = G.vehicles;
    const v = V && V.spawn ? safe(() => V.spawn(id, Object.assign({ persistent: true }, opts || {})), 'spawnVehicle') : null;
    if (v) this._v.push(v);
    return v;
  }

  adoptVehicle(v) {
    if (v && this._v.indexOf(v) < 0) this._v.push(v);
    return v;
  }

  releaseVehicle(v) {
    const i = this._v.indexOf(v);
    if (i >= 0) this._v.splice(i, 1);
  }

  npc(opts) {
    const N = G.npcs;
    const n = N && N.spawn ? safe(() => N.spawn(Object.assign({ persistent: true }, opts || {})), 'spawnNpc') : null;
    if (n) this._n.push(n);
    return n;
  }

  adoptNpc(n) {
    if (n && this._n.indexOf(n) < 0) this._n.push(n);
    return n;
  }

  releaseNpc(n) {
    const i = this._n.indexOf(n);
    if (i >= 0) this._n.splice(i, 1);
  }

  add(obj) {
    if (!obj) return obj;
    if (G.scene) G.scene.add(obj);
    obj.userData.actSession = true; // tests check nothing tagged is left in the scene after cleanup
    this._o.push(obj);
    return obj;
  }

  entity(e) {
    if (e && G.entities && G.entities.add) safe(() => G.entities.add(e), 'entityAdd');
    if (e) this._e.push(e);
    return e;
  }

  removeEntity(e) {
    const i = this._e.indexOf(e);
    if (i >= 0) this._e.splice(i, 1);
    if (e) {
      e.alive = false;
      if (G.entities && G.entities.remove) safe(() => G.entities.remove(e), 'entityRemove');
    }
  }

  marker(opts) {
    if (!G.ui || !G.ui.marker) return null;
    const id = safe(() => G.ui.marker.add(opts), 'marker');
    if (id && this._m.indexOf(id) < 0) this._m.push(id);
    return id;
  }

  unmark(id) {
    if (G.ui && G.ui.marker) safe(() => G.ui.marker.remove(id), 'unmark');
    const i = this._m.indexOf(id);
    if (i >= 0) this._m.splice(i, 1);
  }

  blip(opts) {
    const M = G.ui && G.ui.minimap;
    if (!M || !M.addBlip) return null;
    const id = safe(() => M.addBlip(opts), 'blip');
    if (id && this._b.indexOf(id) < 0) this._b.push(id);
    return id;
  }

  unblip(id) {
    const M = G.ui && G.ui.minimap;
    if (M && M.removeBlip) safe(() => M.removeBlip(id), 'unblip');
    const i = this._b.indexOf(id);
    if (i >= 0) this._b.splice(i, 1);
  }

  dest(pos, opts) {
    const M = G.markers;
    if (M && M.destination) safe(() => M.destination(pos, opts || {}), 'destination');
    this._dest = !!pos;
  }

  fx(handle) {
    if (handle) this._f.push(handle);
    return handle;
  }

  emitter(preset, opts) {
    const P = G.particles;
    if (!P || !P.emitter) return null;
    return this.fx(safe(() => P.emitter(preset, opts), 'emitter'));
  }

  on(name, fn) {
    G.events.on(name, fn);
    this._ev.push([name, fn]);
  }

  defer(fn) {
    if (typeof fn === 'function') this._x.push(fn);
  }

  slowmo(scale) {
    const T = G.time;
    if (!T || !T.pushScale) return () => {};
    const rel = safe(() => T.pushScale(scale), 'pushScale');
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      if (typeof rel === 'function') safe(rel, 'releaseScale');
    };
    this._x.push(release);
    return release;
  }

  /**
   * cam(blend) → {look(px,py,pz, tx,ty,tz, k, fov), release()} — takes the camera rig into `free`
   * mode for a staged shot; look() eases the camera (k = 0..1 per call, 1 = snap) to the pose; the
   * normal follow / vehicle camera comes back on release() or session cleanup.
   */
  cam(blend) {
    const R = G.cameraRig;
    const noop = { look() {}, release() {}, active: false };
    if (!R || !R.setMode || !R.free) return noop;
    const prev = R.mode;
    safe(() => R.setMode('free', { blend: blend === undefined ? 0.6 : blend }), 'camFree');
    let init = false;
    let done = false;
    const c = {
      active: true,
      look(px, py, pz, tx, ty, tz, k, fov) {
        if (done) return;
        const f = R.free;
        if (!init || k >= 1) {
          f.pos.set(px, py, pz);
          init = true;
        } else {
          const a = Math.max(0, Math.min(1, k));
          f.pos.x += (px - f.pos.x) * a;
          f.pos.y += (py - f.pos.y) * a;
          f.pos.z += (pz - f.pos.z) * a;
        }
        const dx = tx - f.pos.x;
        const dy = ty - f.pos.y;
        const dz = tz - f.pos.z;
        f.yaw = Math.atan2(dx, dz);
        f.pitch = -Math.atan2(dy, Math.hypot(dx, dz));
        f.roll = 0;
        if (fov) f.fov = fov;
      },
      release() {
        if (done) return;
        done = true;
        c.active = false;
        const P = G.player;
        const back = prev && prev !== 'free' && prev !== 'photo' ? prev : P && P.vehicle ? 'vehicle' : 'follow';
        safe(() => R.setMode(back, { blend: 0.5 }), 'camBack');
      },
    };
    this._x.push(c.release);
    return c;
  }

  cleanup() {
    for (const [n, fn] of this._ev) safe(() => G.events.off(n, fn), 'off');
    this._ev.length = 0;
    for (const f of this._x.splice(0)) safe(f, 'disposer');
    for (const h of this._f.splice(0)) if (h && h.stop) safe(() => h.stop(), 'fxStop');
    for (const id of this._m.splice(0)) if (G.ui && G.ui.marker) safe(() => G.ui.marker.remove(id), 'unmark');
    for (const id of this._b.splice(0)) if (G.ui && G.ui.minimap) safe(() => G.ui.minimap.removeBlip(id), 'unblip');
    if (this._dest && G.markers && G.markers.destination) safe(() => G.markers.destination(null), 'destClear');
    this._dest = false;
    for (const e of this._e.splice(0)) {
      e.alive = false;
      if (G.entities && G.entities.remove) safe(() => G.entities.remove(e), 'entityRemove');
      if (e.dispose) safe(() => e.dispose(), 'entityDispose');
    }
    for (const o of this._o.splice(0)) {
      if (o.parent) o.parent.remove(o);
      if (o.userData && o.userData.dispose) safe(() => o.userData.dispose(), 'objDispose');
    }
    const P = G.player;
    for (const n of this._n.splice(0)) {
      if (!n || n.alive === false && n.removed) continue;
      if (G.npcs && G.npcs.despawn) safe(() => G.npcs.despawn(n), 'despawnNpc');
    }
    for (const v of this._v.splice(0)) {
      if (!v) continue;
      if (P && P.vehicle === v) {
        v.persistent = false; // the player keeps driving it: back to the normal lifecycle
        continue;
      }
      if (v.ai && v.ai.detach) safe(() => v.ai.detach(), 'aiDetach');
      if (G.traffic && G.traffic.remove && v.ai !== undefined) safe(() => G.traffic.remove(v), 'trafficRemove');
      if (G.vehicles && G.vehicles.list && G.vehicles.list.indexOf && G.vehicles.list.indexOf(v) >= 0 && G.vehicles.despawn) safe(() => G.vehicles.despawn(v), 'despawn');
    }
  }
}

// ---- streamed world objects (collectibles, district memory props) live under one persistent group,
// so streaming them in and out never changes the scene's direct children
let root = null;
export function actRoot() {
  if (!root) {
    root = new THREE.Group();
    root.name = 'activities';
  }
  if (G.scene && root.parent !== G.scene) G.scene.add(root);
  return root;
}

// ---- small shared meshes ----------------------------------------------------------------------------
let glowTex = null;
/** soft radial glow texture (additive sprites) */
export function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  gr.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

/** makeGlow(color, size, opacity) → additive Sprite (material owned by the sprite) */
export function makeGlow(color, size, opacity) {
  const m = new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(color), transparent: true, opacity: opacity === undefined ? 0.8 : opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(size || 2);
  s.renderOrder = 5;
  s.layers.set(1);
  s.layers.enable(0);
  s.userData.dispose = () => m.dispose();
  return s;
}

/** geometry helper: append a transformed geometry with a vertex colour into lists for merging */
export function colored(geo, color, m) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (m) g.applyMatrix4(m);
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

/** merge(list) → one BufferGeometry (position, normal, color) */
export function merge(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Euler();
/** mat(x, y, z, rx, ry, rz, sx, sy, sz) → shared Matrix4 (copy before keeping) */
export function mat(x, y, z, rx, ry, rz, sx, sy, sz) {
  _e.set(rx || 0, ry || 0, rz || 0);
  _q.setFromEuler(_e);
  _p.set(x || 0, y || 0, z || 0);
  _s.set(sx === undefined ? 1 : sx, sy === undefined ? (sx === undefined ? 1 : sx) : sy, sz === undefined ? (sx === undefined ? 1 : sx) : sz);
  return _m4.compose(_p, _q, _s);
}

/** fade a light flash / camera shake near a point */
export function shake(amount, pos) {
  if (G.fx && G.fx.shake) safe(() => G.fx.shake(amount, pos), 'shake');
}

export function particles(preset, pos, opts) {
  if (G.particles && G.particles.emit) safe(() => G.particles.emit(preset, pos, opts), 'emit');
}

export function news(kind, text, category) {
  const N = G.news;
  if (!N) return null;
  if (text && N.post) return safe(() => N.post(text, category || 'general'), 'newsPost');
  return null;
}

export function stimulus(kind, pos, radius, intensity, source) {
  G.events.emit('stimulus', { kind, pos, radius, intensity, source: source || null });
}

export function fmtMs(s) {
  if (!Number.isFinite(s) || s < 0) return '--:--.--';
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r.toFixed(2);
}

export function fmtDist(m) {
  return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m';
}
