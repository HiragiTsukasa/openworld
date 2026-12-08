// MUGEN CITY — landmarks stage 2: live parts of the great landmarks (helpers for landmarks.js).
//
// * anims — rotating parts built by the type generators through `ctx.anim(spec)`: ferris wheel
//   (wheel + upright instanced gondolas), lighthouse beam, wind-turbine rotors, radar dishes.
//   At LOD0 each spec becomes a small group of meshes (shared landmark materials) that turns in
//   `updateAnims`; at LOD1 / LOD2 the same geometry is baked static into the far shell.
// * uses — interaction points (`ctx.use(spec)`): ride the ferris wheel, ring a shrine / temple
//   bell, coin binoculars (scenic camera), tower ladders, base-jump point, onsen pools. They are
//   `structure` entities with `getInteractions`, registered while the landmark is at LOD0.
// * rides / scenic view / soaking run from `fixedLive` / `updateLive`.
// * restricted zones (military base, prison) for the police module.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { Builder } from './lm_geom.js';

const _w = [0, 0, 0];
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

function toWorld(f, lx, ly, lz, out) {
  out[0] = f.cx + lx * f.c + lz * f.s;
  out[1] = f.y + ly;
  out[2] = f.cz - lx * f.s + lz * f.c;
  return out;
}

// ------------------------------------------------------------------------------------------------
// anims
// ------------------------------------------------------------------------------------------------

/** bake(spec, glowKeys) — runs spec.build (and spec.gondola.build) into private bucket maps */
export function bakeAnim(spec, glowKeys) {
  const frame = { cx: 0, cz: 0, y: 0, yaw: 0 };
  spec.buckets = new Map();
  const B = new Builder(spec.buckets, frame, glowKeys, null);
  spec.build(B, 0);
  spec.tris = B.tris;
  if (spec.gondola) {
    spec.gBuckets = new Map();
    const Bg = new Builder(spec.gBuckets, frame, glowKeys, null);
    spec.gondola.build(Bg, 0);
    spec.tris += Bg.tris * spec.gondola.n;
  }
}

let beamMat = null;
function beamMaterial() {
  if (beamMat) return beamMat;
  // no fog: fog would mix the far end toward the (pale) fog colour, which additive blending then adds
  beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  beamMat.name = 'landmarks:beam';
  return beamMat;
}

/**
 * beamGeometry(len, r0, r1) — open cone along +x (additive light beam): bright at the apex,
 * down to a third at 30 % of the length, black at the far end (so a camera inside the cone,
 * or terrain cutting it, never reads as a solid white wedge)
 */
function beamGeometry(len, r0, r1, rgb) {
  const segs = 12;
  const pos = [];
  const colr = [];
  const idx = [];
  const rings = [[0.3, r0, 1], [len * 0.08, r0 + (r1 - r0) * 0.08, 0.4], [len * 0.3, r0 + (r1 - r0) * 0.3, 0.12], [len, r1, 0]];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const cy = Math.cos(a);
    const sz = Math.sin(a);
    for (const [x, r, k] of rings) {
      pos.push(x, cy * r, sz * r);
      colr.push(rgb[0] * k, rgb[1] * k, rgb[2] * k);
    }
  }
  const n = rings.length;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j;
      const b = (i + 1) * n + j;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * makeAnims(item, chunk, materialFor, makeMesh) — LOD0 meshes for the item's anim specs; groups
 * go into item.dyn (removed with the chunk), geometries into item.animGeos (disposed).
 */
export function makeAnims(item, chunk, makeMesh) {
  const f = item.frame;
  item.anims = [];
  item.animGeos = [];
  for (const spec of item.out.anims) {
    if (!spec.buckets) continue;
    const group = new THREE.Group();
    group.name = 'lm:anim:' + spec.kind;
    toWorld(f, spec.x, spec.y, spec.z, _w);
    group.position.set(_w[0], _w[1], _w[2]);
    group.rotation.y = f.yaw + (spec.yaw || 0);
    const inner = new THREE.Group();
    group.add(inner);
    for (const [key, bucket] of spec.buckets) {
      if (bucket.empty) continue;
      const mesh = makeMesh(key, bucket);
      mesh.matrixAutoUpdate = true;
      mesh.castShadow = spec.shadow !== false && mesh.castShadow;
      inner.add(mesh);
      item.animGeos.push(mesh.geometry);
    }
    const a = { spec, group, inner, angle: spec.phase || 0, inst: [], seatLocal: null };
    if (spec.gondola && spec.gBuckets) {
      const n = spec.gondola.n;
      for (const [key, bucket] of spec.gBuckets) {
        if (bucket.empty) continue;
        const proto = makeMesh(key, bucket);
        const im = new THREE.InstancedMesh(proto.geometry, proto.material, n);
        im.name = 'lm:gondola:' + key;
        im.castShadow = key !== 'int_glow' && key !== 'glass';
        im.receiveShadow = false;
        im.frustumCulled = false;
        const ck = spec.gondola.colorKeys || ['int_glow'];
        if (spec.gondola.colors && ck.includes(key)) {
          for (let i = 0; i < n; i++) {
            const hex = spec.gondola.colors[i % spec.gondola.colors.length];
            im.setColorAt(i, _c.setHex(hex));
          }
        }
        group.add(im);
        a.inst.push(im);
        item.animGeos.push(proto.geometry);
      }
    }
    if (spec.kind === 'beam') {
      const geo = beamGeometry(spec.len || 260, spec.r0 || 0.4, spec.r1 || 16, spec.rgb || [0.55, 0.5, 0.38]);
      const m1 = new THREE.Mesh(geo, beamMaterial());
      m1.name = 'lm:beam';
      m1.renderOrder = 3;
      m1.frustumCulled = false;
      // tilt per cone (Euler XYZ: the z tilt applies before the y flip, so both cones tilt alike)
      m1.rotation.set(0, 0, -(spec.tilt || 0));
      const beams = new THREE.Group();
      beams.add(m1);
      if (!spec.single) {
        const m2 = new THREE.Mesh(geo, beamMaterial());
        m2.name = 'lm:beam';
        m2.rotation.set(0, Math.PI, -(spec.tilt || 0));
        m2.renderOrder = 3;
        m2.frustumCulled = false;
        beams.add(m2);
      }
      inner.add(beams);
      a.beams = beams;
      item.animGeos.push(geo);
    }
    chunk.group.add(group);
    item.dyn.push(group);
    item.anims.push(a);
    poseAnim(a, 0);
  }
}

const AXIS = { x: 0, y: 1, z: 2 };

function poseAnim(a, night) {
  const s = a.spec;
  const ax = AXIS[s.axis || 'y'];
  if (ax === 0) a.inner.rotation.x = a.angle;
  else if (ax === 1) a.inner.rotation.y = a.angle;
  else a.inner.rotation.z = a.angle;
  if (a.inst.length) {
    // gondolas hang upright from the rim points of a wheel turning about the part's z axis
    const g = s.gondola;
    const n = g.n;
    for (let i = 0; i < n; i++) {
      const t = a.angle + (i / n) * Math.PI * 2;
      _p.set(Math.cos(t) * g.R, Math.sin(t) * g.R, 0);
      _m.makeTranslation(_p.x, _p.y, _p.z);
      for (let k = 0; k < a.inst.length; k++) a.inst[k].setMatrixAt(i, _m);
    }
    for (let k = 0; k < a.inst.length; k++) a.inst[k].instanceMatrix.needsUpdate = true;
  }
  if (a.beams) a.beams.visible = night > 0.25;
}

/** updateAnims(item, dt, night) — advance and pose the item's rotating parts */
export function updateAnims(item, dt, night, near) {
  if (!item.anims) return;
  for (let i = 0; i < item.anims.length; i++) {
    const a = item.anims[i];
    const s = a.spec;
    a.angle += (s.speed || 0) * dt;
    if (a.angle > 1e4 || a.angle < -1e4) a.angle %= Math.PI * 2;
    // far away the gondolas / blades still turn but at a lower cadence
    a.skip = (a.skip || 0) + dt;
    if (!near && a.skip < 0.2 && !a.beams) continue;
    a.skip = 0;
    poseAnim(a, night);
  }
}

/** world position of gondola i's seat of a ferris anim → out (THREE.Vector3) */
export function gondolaSeat(item, a, i, out) {
  const g = a.spec.gondola;
  const t = a.angle + (i / g.n) * Math.PI * 2;
  const lx = Math.cos(t) * g.R + (g.seat ? g.seat[0] : 0);
  const ly = Math.sin(t) * g.R + (g.seat ? g.seat[1] : -1.9);
  const lz = g.seat ? g.seat[2] : 0;
  // part frame → lot frame → world
  const s = a.spec;
  const cy = Math.cos(s.yaw || 0);
  const sy = Math.sin(s.yaw || 0);
  const px = s.x + lx * cy + lz * sy;
  const pz = s.z - lx * sy + lz * cy;
  toWorld(item.frame, px, s.y + ly, pz, _w);
  out.set(_w[0], _w[1], _w[2]);
  return out;
}

export function disposeAnims(item) {
  if (item.animGeos) for (const g of item.animGeos) g.dispose();
  item.animGeos = null;
  item.anims = null;
}

// ------------------------------------------------------------------------------------------------
// uses (interaction points)
// ------------------------------------------------------------------------------------------------

const USE_LABEL = {
  ride: ['観覧車に乗る', 'ferris'], pray: ['お参りする', 'torii'], bell: ['鐘をつく', 'bell'], binoculars: ['双眼鏡を覗く', 'binoculars'],
  climb: ['はしごを登る', 'climb'], down: ['はしごを下りる', 'arrow_down'], jump: ['飛び降りる', 'parachute'], soak: ['湯に浸かる', 'onsen'], scope: ['望遠鏡を覗く', 'telescope'],
};

export const live = {
  ride: null, // {item, anim, index, exit {x, y, z, yaw}}
  scenic: null, // {item, use, prevMode, prevFov}
  soak: null,
  cooldown: new Map(), // use key → game time of the last use
  blessUntil: 0,
  rides: 0,
  prays: 0,
  scenics: 0,
};

export function makeUses(item) {
  item.useEntities = [];
  const f = item.frame;
  for (let i = 0; i < item.out.uses.length; i++) {
    const u = item.out.uses[i];
    toWorld(f, u.x, u.y, u.z, _w);
    u.wx = _w[0];
    u.wy = _w[1];
    u.wz = _w[2];
    u.wyaw = f.yaw + (u.yaw || 0);
    u.key = item.rec.key + ':u' + i;
    const lab = USE_LABEL[u.kind] || [u.label || '使う', 'interact'];
    const e = {
      type: 'structure', name: u.label || lab[0], poi: item.rec.poi, landmark: item, use: u, dynamic: false, alive: true,
      pos: new THREE.Vector3(u.wx, u.wy + 0.9, u.wz), radius: 0.4, list: null,
      getInteractions() {
        if (u.kind === 'soak' || u.passive) return null;
        if (live.ride || live.scenic) return null;
        return this.list;
      },
    };
    e.list = [{ id: 'lm_' + u.kind, label: u.label || lab[0], icon: u.icon || lab[1], priority: 4, hold: u.hold || 0, range: u.range || 2.6, action: () => doUse(item, u) }];
    item.useEntities.push(e);
    try {
      if (G.entities && G.entities.add) G.entities.add(e);
    } catch (err) {
      reportError(err, 'landmarks', 'use entity');
    }
  }
}

export function disposeUses(item) {
  if (live.ride && live.ride.item === item) endRide(true);
  if (live.scenic && live.scenic.item === item) endScenic();
  if (!item.useEntities) return;
  for (const e of item.useEntities) {
    e.alive = false;
    try {
      G.entities.remove(e);
    } catch (_e) {
      /* ignore */
    }
  }
  item.useEntities = null;
}

function notify(text, type, icon) {
  try {
    if (G.ui && G.ui.notify) G.ui.notify(text, { type: type || 'info', icon: icon || 'info' });
  } catch (_e) {
    /* ignore */
  }
}

/** doUse(item, use) — run an interaction point (also the public `G.landmarks.use`) */
export function doUse(item, u) {
  const p = G.player;
  if (!p) return false;
  const now = G.time ? G.time.game : 0;
  switch (u.kind) {
    case 'ride':
      return startRide(item, u);
    case 'pray':
    case 'bell': {
      G.audio.play('bell', { pos: { x: u.wx, y: u.wy + 2, z: u.wz }, volume: u.kind === 'bell' ? 1 : 0.7, pitch: u.kind === 'bell' ? 0.55 : 1.2 });
      const last = live.cooldown.get(u.key);
      if (last !== undefined && now - last < 180) {
        notify(u.kind === 'bell' ? '鐘の音が響いた' : 'お参りした', 'info', u.kind === 'bell' ? 'bell' : 'torii');
        return true;
      }
      live.cooldown.set(u.key, now);
      live.prays++;
      // blessing: full health, some armour, a short-lived luck flag others may read
      if (typeof p.heal === 'function') p.heal(p.maxHealth || 100);
      if (typeof p.addArmor === 'function') p.addArmor(u.kind === 'bell' ? 25 : 40);
      live.blessUntil = now + 600;
      if (G.stats && G.stats.inc) G.stats.inc(u.kind === 'bell' ? 'templeBells' : 'shrineVisits', 1);
      G.events.emit('landmark:blessing', { poi: item.rec.poi, kind: u.kind, until: live.blessUntil });
      notify(u.kind === 'bell' ? 'ご利益：体力と防具が回復した' : 'ご利益：体力と防具が回復した（しばらく幸運）', 'good', u.kind === 'bell' ? 'bell' : 'torii');
      return true;
    }
    case 'binoculars':
    case 'scope':
      return startScenic(item, u);
    case 'climb':
    case 'down': {
      const t = u.to;
      if (!t) return false;
      toWorld(item.frame, t.x, t.y, t.z, _w);
      p.teleport(_w[0], _w[1] + 0.05, _w[2], item.frame.yaw + (t.yaw || 0));
      return true;
    }
    case 'jump': {
      if (G.inventory && typeof G.inventory.give === 'function') {
        try {
          if (!(G.inventory.has && G.inventory.has('parachute'))) G.inventory.give('parachute', 1);
        } catch (_e) {
          /* optional */
        }
      }
      const yaw = u.wyaw;
      const sx = Math.sin(yaw);
      const sz = Math.cos(yaw);
      p.teleport(u.wx + sx * 1.6, u.wy + 0.2, u.wz + sz * 1.6, yaw);
      if (p.velocity) p.velocity.set(sx * 5, 3, sz * 5);
      const m = p.motion;
      if (m) {
        m.vx = sx * 5;
        m.vz = sz * 5;
        m.vy = 3;
      }
      G.events.emit('stimulus', { kind: 'stunt', pos: p.pos, radius: 60, intensity: 0.6, source: p });
      if (G.stats && G.stats.inc) G.stats.inc('baseJumps', 1);
      return true;
    }
    default:
      if (typeof u.action === 'function') return u.action(item, u);
      return false;
  }
}

// ---- ferris wheel ride ----------------------------------------------------------------------------

const _seat = new THREE.Vector3();

function startRide(item, u) {
  const p = G.player;
  if (!item.anims || !p || p.state !== 'foot') return false;
  const a = item.anims.find((x) => x.spec.kind === 'ferris');
  if (!a) return false;
  // the gondola closest to the bottom of the wheel
  const g = a.spec.gondola;
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < g.n; i++) {
    const t = a.angle + (i / g.n) * Math.PI * 2;
    const d = Math.abs(Math.sin(t) + 1) + Math.abs(Math.cos(t)) * 0.2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  gondolaSeat(item, a, best, _seat);
  const ok = p.sit ? p.sit({ pos: { x: _seat.x, y: _seat.y, z: _seat.z }, yaw: u.wyaw + Math.PI, entity: null, seat: 'sit' }) : false;
  if (!ok && p.state !== 'sit') return false;
  live.ride = { item, anim: a, index: best, exit: { x: u.wx, y: u.wy, z: u.wz, yaw: u.wyaw }, t: 0, maxY: _seat.y, startY: _seat.y };
  live.rides++;
  G.events.emit('landmark:ride', { poi: item.rec.poi, on: true });
  notify('観覧車に乗った（立つ で降りる）', 'info', 'ferris');
  return true;
}

export function endRide(silent) {
  const r = live.ride;
  if (!r) return;
  live.ride = null;
  const p = G.player;
  if (p) {
    if (p.state === 'sit') p.setState('foot');
    if (p.state === 'foot' || p.state === 'sit') p.teleport(r.exit.x, r.exit.y + 0.05, r.exit.z, r.exit.yaw);
  }
  G.events.emit('landmark:ride', { poi: r.item.rec.poi, on: false });
  if (!silent) notify('観覧車を降りた', 'info', 'ferris');
}

// ---- scenic camera (binoculars / telescope) ---------------------------------------------------------

function startScenic(item, u) {
  const p = G.player;
  const R = G.cameraRig;
  if (!p || !R || typeof R.setMode !== 'function' || p.state !== 'foot') return false;
  if (p.sit) p.sit({ pos: { x: u.wx - Math.sin(u.wyaw) * 0.55, y: u.wy, z: u.wz - Math.cos(u.wyaw) * 0.55 }, yaw: u.wyaw, entity: null, seat: 'sit' });
  if (p.character && p.character.setState) p.character.setState('idle', { fade: 0.2 });
  live.scenic = { item, use: u, prevMode: R.mode || 'follow', speed: R.free ? R.free.speed : 10, t: 0 };
  R.setMode('free', { blend: 0.6 });
  const f = R.free;
  if (f) {
    f.pos.set(u.wx, u.wy + (u.eye || 1.55), u.wz);
    f.yaw = u.wyaw;
    f.pitch = u.pitch !== undefined ? u.pitch : 0.04;
    f.fov = u.fov || 28;
    f.speed = 1e-6;
  }
  live.scenics++;
  notify(u.kind === 'scope' ? '望遠鏡：ドラッグで見回す／立つ で戻る' : '双眼鏡：ドラッグで見回す／立つ で戻る', 'info', u.kind === 'scope' ? 'telescope' : 'binoculars');
  return true;
}

export function endScenic() {
  const s = live.scenic;
  if (!s) return;
  live.scenic = null;
  const R = G.cameraRig;
  if (R) {
    if (R.free) {
      R.free.speed = s.speed || 10;
      R.free.fov = 60;
    }
    if (R.mode === 'free') R.setMode(s.prevMode === 'free' ? 'follow' : s.prevMode || 'follow', { blend: 0.5 });
  }
  const p = G.player;
  if (p && p.state === 'sit') p.setState('foot');
}

// ---- per tick --------------------------------------------------------------------------------------

/** fixedLive(dt) — the rider follows the gondola (before the player's own tick) */
export function fixedLive(dt) {
  const r = live.ride;
  if (!r) return;
  const p = G.player;
  if (!p || p.state !== 'sit' || !r.item.anims) {
    endRide(false);
    return;
  }
  r.t += dt;
  gondolaSeat(r.item, r.anim, r.index, _seat);
  p.pos.set(_seat.x, _seat.y, _seat.z);
  if (p.velocity) p.velocity.set(0, 0, 0);
  if (_seat.y > r.maxY) r.maxY = _seat.y;
}

/** updateLive(dt) — scenic view exit, onsen soaking */
export function updateLive(dt, items) {
  const p = G.player;
  if (live.scenic) {
    live.scenic.t += dt;
    if (!p || p.state !== 'sit' || G.cameraRig.mode !== 'free') endScenic();
  }
  // soaking: inside an onsen pool volume → heal, steam prompt once
  if (!p || p.state !== 'foot' || p.vehicle) {
    live.soak = null;
    return;
  }
  let soak = null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.lod !== 0 || !it.soaks) continue;
    const dx = p.pos.x - it.pos.x;
    const dz = p.pos.z - it.pos.z;
    if (dx * dx + dz * dz > (it.radius + 5) ** 2) continue;
    const f = it.frame;
    const lx = dx * f.c - dz * f.s;
    const lz = dx * f.s + dz * f.c;
    for (const s of it.soaks) {
      if (lx > s.x0 && lx < s.x1 && lz > s.z0 && lz < s.z1 && p.pos.y < f.y + s.y + 0.4) {
        soak = s;
        break;
      }
    }
    if (soak) break;
  }
  if (soak && soak.lava) {
    live.soak = null;
    live.burnT = (live.burnT || 0) - dt;
    if (live.burnT <= 0) {
      live.burnT = 0.5;
      try {
        if (G.combat && G.combat.dealDamage) G.combat.dealDamage(p, 18, { type: 'fire', point: p.pos });
        else if (p.takeDamage) p.takeDamage(18, { type: 'fire' });
        if (G.fire && G.fire.ignite && Math.random() < 0.3) G.fire.ignite(p, { size: 0.6 });
      } catch (err) {
        reportError(err, 'landmarks', 'lava');
      }
    }
  } else if (soak) {
    if (!live.soak) notify('温泉で体力が回復していく', 'good', 'onsen');
    live.soak = soak;
    live.soaks = (live.soaks || 0) + dt;
    if (typeof p.heal === 'function' && p.health < p.maxHealth) p.heal(6 * dt);
  } else live.soak = null;
}

// ------------------------------------------------------------------------------------------------
// restricted zones
// ------------------------------------------------------------------------------------------------

/** makeZone(rec, kind, level, margin) — oriented rectangle over a landmark's lot */
export function makeZone(rec, kind, level, margin) {
  const m = margin || 0;
  const c = Math.cos(rec.yaw);
  const s = Math.sin(rec.yaw);
  const hw = rec.w * 0.5 + m;
  const hd = rec.d * 0.5 + m;
  return {
    id: rec.key + ':zone', poi: rec.poi, type: rec.type, kind, name: rec.name, level: level || 3,
    cx: rec.cx, cz: rec.cz, yaw: rec.yaw, w: hw * 2, d: hd * 2, y0: rec.y - 20, y1: rec.y + 300,
    /** contains(x, z, y?) → true inside the zone (y optional) */
    contains(x, z, y) {
      const dx = x - rec.cx;
      const dz = z - rec.cz;
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      if (lx < -hw || lx > hw || lz < -hd || lz > hd) return false;
      return !(Number.isFinite(y) && (y < this.y0 || y > this.y1));
    },
    /** corners → [{x, z}] (map overlays) */
    polygon() {
      return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, lz]) => ({ x: rec.cx + lx * c + lz * s, z: rec.cz - lx * s + lz * c }));
    },
  };
}

// ------------------------------------------------------------------------------------------------
// particle emitters (steam, spray, lava embers, chimney smoke) — LOD0 only, by camera distance
// ------------------------------------------------------------------------------------------------

/** updateFx(item, camPos, night) — start / stop the item's emitters (0.7 s cadence) */
export function updateFx(item, cam, night) {
  const P = G.particles;
  if (!P || typeof P.emitter !== 'function') return;
  const f = item.frame;
  if (!item.fxs) item.fxs = item.out.fx.map(() => null);
  for (let i = 0; i < item.out.fx.length; i++) {
    const s = item.out.fx[i];
    if (s.wx === undefined) {
      toWorld(f, s.x, s.y, s.z, _w);
      s.wx = _w[0];
      s.wy = _w[1];
      s.wz = _w[2];
    }
    const r = s.range || 160;
    const want = (cam.x - s.wx) ** 2 + (cam.z - s.wz) ** 2 < r * r && (!s.night || night > 0.3);
    const h = item.fxs[i];
    if (want && (!h || !h.alive)) {
      try {
        item.fxs[i] = P.emitter(s.preset, { pos: { x: s.wx, y: s.wy, z: s.wz }, dir: s.dir || { x: 0, y: 1, z: 0 }, rate: s.rate || 4, scale: s.scale || 1, color: s.color, cull: r });
      } catch (err) {
        reportError(err, 'landmarks', 'fx');
        s.range = 0;
      }
    } else if (!want && h) {
      try {
        h.stop();
      } catch (_e) {
        /* ignore */
      }
      item.fxs[i] = null;
    }
  }
}

export function disposeFx(item) {
  if (!item.fxs) return;
  for (const h of item.fxs) {
    if (!h) continue;
    try {
      h.stop();
    } catch (_e) {
      /* ignore */
    }
  }
  item.fxs = null;
}
