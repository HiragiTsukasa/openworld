// MUGEN CITY — police helper: roadblocks on the predicted route, spike strips, level-6 walls.
//
// A roadblock = 2 police vehicles (SWAT vans / APCs at higher levels) parked at an angle across
// the road with light bars flashing, A-frame barricades closing the edges and sidewalks, a cone
// taper, a spike strip 14 m in front (pops the tyres of any non-police vehicle rolling over it)
// and 2–3 guards with weapons drawn; at level 6 a line of concrete jersey barriers (static
// colliders) replaces the barricades. Barricades and cones are knocked flying by vehicles.
// Everything visual is pooled in a few InstancedMeshes (≈ 5 draw calls for all roadblocks).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G, reportError } from '../core/game.js';
import { S, rnd, d2, cameraSees, radio, playerSpeed } from './pol_shared.js';
import { spawnOfficer, removeOfficer } from './pol_officer.js';

const MAX = { bar: 28, cone: 40, spike: 16, wall: 24 };
const SPIKE_LEN = 2;
const WALL_LEN = 3;
let meshes = null; // {bar, lamp, cone, spike, wall}
const free = { bar: [], cone: [], spike: [], wall: [] };
const items = []; // knockable / animated instances {kind, slot, x, y, z, yaw, vx, vy, vz, spin, rx, t, knocked, rb}
let rbSeq = 0;
let rbT = 18; // first roadblock after a while in a level ≥ 3 pursuit
let blinkT = 0;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _ns = { segment: null, x: 0, z: 0 };

// ---------------------------------------------------------------------------------------------
// procedural models
// ---------------------------------------------------------------------------------------------

function boardTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  const stripes = (y0, h) => {
    g.save();
    g.beginPath();
    g.rect(0, y0, 512, h);
    g.clip();
    g.fillStyle = '#f2c21b';
    g.fillRect(0, y0, 512, h);
    g.fillStyle = '#141414';
    for (let x = -h; x < 512 + h; x += 44) {
      g.beginPath();
      g.moveTo(x, y0 + h);
      g.lineTo(x + 22, y0 + h);
      g.lineTo(x + 22 + h, y0);
      g.lineTo(x + h, y0);
      g.closePath();
      g.fill();
    }
    g.restore();
  };
  stripes(0, 86);
  stripes(86, 86);
  const font = '"Hiragino Sans","Noto Sans JP","Yu Gothic",system-ui,sans-serif';
  // panel 1: 立入禁止
  g.fillStyle = '#f7f7f4';
  g.fillRect(150, 10, 212, 66);
  g.fillStyle = '#d0141e';
  g.font = '900 50px ' + font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('立入禁止', 256, 45);
  // panel 2: police name
  g.fillStyle = '#1b2a55';
  g.fillRect(140, 96, 232, 66);
  g.fillStyle = '#ffffff';
  g.font = '800 38px ' + font;
  g.fillText('ムゲン島警察', 256, 131);
  // legs / frame: brushed grey
  const gr = g.createLinearGradient(0, 172, 0, 256);
  gr.addColorStop(0, '#9aa0a6');
  gr.addColorStop(1, '#5c6168');
  g.fillStyle = gr;
  g.fillRect(0, 172, 512, 84);
  // weathering
  g.globalAlpha = 0.08;
  for (let i = 0; i < 260; i++) {
    g.fillStyle = Math.random() < 0.5 ? '#000' : '#fff';
    g.fillRect(Math.random() * 512, Math.random() * 172, 1 + Math.random() * 3, 1 + Math.random() * 2);
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** remap a geometry's uvs into an atlas rect (canvas pixels, top-left origin) */
function atlas(geo, x0, y0, x1, y1) {
  const uv = geo.attributes.uv;
  const u0 = x0 / 512;
  const u1 = x1 / 512;
  const v0 = 1 - y1 / 256;
  const v1 = 1 - y0 / 256;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  return geo;
}

/** non-indexed copy for mergeGeometries (only indexed geometry is converted: no three.js warning) */
const flat = (g) => (g.index ? g.toNonIndexed() : g);

function paint(geo, color, fn) {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  const c = new THREE.Color();
  const pos = geo.attributes.position;
  for (let i = 0; i < n; i++) {
    c.set(fn ? fn(pos.getX(i), pos.getY(i), pos.getZ(i)) : color);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function barricadeGeometry() {
  const parts = [];
  // boards (front faces carry the atlas; the box uvs cover every face, fine at this size)
  const top = new THREE.BoxGeometry(1.8, 0.28, 0.035);
  atlas(top, 0, 0, 512, 86);
  top.translate(0, 0.92, 0);
  parts.push(top);
  const low = new THREE.BoxGeometry(1.8, 0.26, 0.035);
  atlas(low, 0, 86, 512, 172);
  low.translate(0, 0.5, 0);
  parts.push(low);
  // A-frame legs (both ends), cross feet
  for (const sx of [-0.78, 0.78]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.BoxGeometry(0.045, 1.12, 0.045);
      atlas(leg, 10, 180, 500, 250);
      leg.rotateX(sz * 0.27);
      leg.translate(sx, 0.54, sz * 0.15);
      parts.push(leg);
    }
    const foot = new THREE.BoxGeometry(0.06, 0.04, 0.72);
    atlas(foot, 10, 180, 500, 250);
    foot.translate(sx, 0.02, 0);
    parts.push(foot);
  }
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

function lampGeometry() {
  const g = new THREE.CylinderGeometry(0.07, 0.08, 0.12, 12);
  g.translate(-0.7, 1.13, 0);
  const base = new THREE.CylinderGeometry(0.03, 0.03, 0.08, 6);
  base.translate(-0.7, 1.05, 0);
  const m = mergeGeometries([g, base]);
  g.dispose();
  base.dispose();
  return m;
}

function coneGeometry() {
  const body = new THREE.CylinderGeometry(0.028, 0.16, 0.66, 18, 6);
  body.translate(0, 0.37, 0);
  paint(body, 0, (x, y) => (y > 0.36 && y < 0.5 ? 0xf4f4f0 : y > 0.56 && y < 0.62 ? 0xf4f4f0 : 0xff5a14));
  const base = new THREE.BoxGeometry(0.38, 0.04, 0.38);
  base.translate(0, 0.02, 0);
  paint(base, 0x1a1a1a);
  // match attributes (cylinder has uv/normal/position/color; box too)
  const g = mergeGeometries([flat(body), flat(base)]);
  body.dispose();
  base.dispose();
  return g;
}

function spikeGeometry() {
  const parts = [];
  const base = new THREE.BoxGeometry(SPIKE_LEN, 0.03, 0.26);
  base.translate(0, 0.015, 0);
  paint(base, 0x22252a);
  parts.push(flat(base));
  base.dispose();
  // accordion lattice bars
  for (let i = 0; i < 10; i++) {
    const b = new THREE.BoxGeometry(0.3, 0.018, 0.02);
    b.rotateY(i % 2 ? 0.6 : -0.6);
    b.translate(-SPIKE_LEN / 2 + 0.1 + i * 0.2, 0.04, 0);
    paint(b, 0x3a3f46);
    parts.push(flat(b));
    b.dispose();
  }
  for (let i = 0; i < 24; i++) {
    for (const z of [-0.08, 0.08]) {
      const s = new THREE.ConeGeometry(0.016, 0.075, 4);
      s.translate(-SPIKE_LEN / 2 + 0.05 + i * (SPIKE_LEN - 0.1) / 23, 0.068, z + (i % 2 ? 0.02 : -0.02));
      paint(s, 0xc9ced6);
      parts.push(flat(s));
      s.dispose();
    }
  }
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

function wallGeometry() {
  const sh = new THREE.Shape();
  sh.moveTo(-0.3, 0);
  sh.lineTo(0.3, 0);
  sh.lineTo(0.3, 0.075);
  sh.lineTo(0.13, 0.33);
  sh.lineTo(0.075, 0.81);
  sh.lineTo(-0.075, 0.81);
  sh.lineTo(-0.13, 0.33);
  sh.lineTo(-0.3, 0.075);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: WALL_LEN - 0.04, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.012, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(WALL_LEN - 0.04) / 2);
  g.rotateY(Math.PI / 2); // length along local X
  g.computeVertexNormals();
  // a painted reflector band (vertex colours)
  paint(g, 0, (x, y) => (y > 0.52 && y < 0.62 ? 0xf2c21b : 0xd9d5cc));
  return g;
}

function ensureMeshes() {
  if (meshes) return meshes;
  const scene = G.scene || (G.renderer && G.renderer.scene);
  if (!scene) return null;
  const tex = boardTexture();
  const barMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.05 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x5a3a08, emissive: 0xffa21a, emissiveIntensity: 3, roughness: 0.4 });
  const coneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 });
  const spikeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.85 });
  let concrete = null;
  try {
    concrete = G.textures && G.textures.get ? G.textures.get('concrete') : null;
  } catch (_) {
    concrete = null;
  }
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: concrete || null, roughness: 0.92, metalness: 0 });
  const make = (geo, mat, n, shadow) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.frustumCulled = false;
    m.castShadow = !!shadow;
    m.receiveShadow = true;
    for (let i = 0; i < n; i++) m.setMatrixAt(i, _zero);
    m.instanceMatrix.needsUpdate = true;
    m.name = 'police_roadblock';
    scene.add(m);
    return m;
  };
  meshes = {
    bar: make(barricadeGeometry(), barMat, MAX.bar, true),
    lamp: make(lampGeometry(), lampMat, MAX.bar, false),
    cone: make(coneGeometry(), coneMat, MAX.cone, true),
    spike: make(spikeGeometry(), spikeMat, MAX.spike, false),
    wall: make(wallGeometry(), wallMat, MAX.wall, true),
    tex,
  };
  for (const k of ['bar', 'cone', 'spike', 'wall']) {
    free[k].length = 0;
    for (let i = MAX[k] - 1; i >= 0; i--) free[k].push(i);
  }
  return meshes;
}

function setInst(kind, slot, x, y, z, yaw, rx, rz) {
  const m = meshes[kind];
  _e.set(rx || 0, yaw, rz || 0, 'YXZ');
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _m.compose(_p, _q, _s);
  m.setMatrixAt(slot, _m);
  m.instanceMatrix.needsUpdate = true;
  if (kind === 'bar') {
    meshes.lamp.setMatrixAt(slot, _m);
    meshes.lamp.instanceMatrix.needsUpdate = true;
  }
}

function hideInst(kind, slot) {
  const m = meshes[kind];
  m.setMatrixAt(slot, _zero);
  m.instanceMatrix.needsUpdate = true;
  if (kind === 'bar') {
    meshes.lamp.setMatrixAt(slot, _zero);
    meshes.lamp.instanceMatrix.needsUpdate = true;
  }
}

function addItem(rb, kind, x, z, yaw) {
  const slot = free[kind].pop();
  if (slot === undefined) return null;
  const y = G.world ? G.world.groundAt(x, z) : 0;
  const it = { kind, slot, x, y, z, yaw, vx: 0, vy: 0, vz: 0, spin: 0, rx: 0, rz: 0, t: 0, knocked: false, rb, collider: null };
  setInst(kind, slot, x, y, z, yaw, 0, 0);
  items.push(it);
  rb.items.push(it);
  if (kind === 'wall' && G.physics && G.physics.addStatic && G.physics.RAPIER) {
    try {
      const desc = G.physics.RAPIER.ColliderDesc.cuboid(WALL_LEN / 2, 0.42, 0.24);
      it.collider = G.physics.addStatic(desc, { pos: { x, y: y + 0.42, z }, rot: yaw, groups: 'STATIC' });
    } catch (err) {
      reportError(err, 'police', 'wall collider');
    }
  }
  return it;
}

function removeItem(it) {
  if (it.collider && G.physics) {
    try {
      G.physics.remove(it.collider);
    } catch (_) {
      /* gone */
    }
    it.collider = null;
  }
  hideInst(it.kind, it.slot);
  free[it.kind].push(it.slot);
  const i = items.indexOf(it);
  if (i >= 0) items.splice(i, 1);
}

// ---------------------------------------------------------------------------------------------
// placement
// ---------------------------------------------------------------------------------------------

/** walk a polyline to arc length s → {x, z, dx, dz} */
function alongPath(pts, s, out) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l < 1e-3) continue;
    if (acc + l >= s) {
      const f = (s - acc) / l;
      out.x = a.x + (b.x - a.x) * f;
      out.z = a.z + (b.z - a.z) * f;
      out.dx = (b.x - a.x) / l;
      out.dz = (b.z - a.z) / l;
      return true;
    }
    acc += l;
  }
  return false;
}
const _ap = { x: 0, z: 0, dx: 0, dz: 0 };

/** the spot ~dist m ahead of the fleeing player on the road network, out of sight */
function predictSpot(dist) {
  const P = G.player;
  const v = P && P.vehicle;
  const src = v || P;
  if (!src || !src.pos || !G.roads) return null;
  const vel = src.velocity;
  let fx = Math.sin(src.yaw || 0);
  let fz = Math.cos(src.yaw || 0);
  if (vel && Math.hypot(vel.x, vel.z) > 3) {
    const l = Math.hypot(vel.x, vel.z);
    fx = vel.x / l;
    fz = vel.z / l;
  }
  const tx = src.pos.x + fx * dist * 1.5;
  const tz = src.pos.z + fz * dist * 1.5;
  let path = null;
  try {
    path = G.roads.findPath ? G.roads.findPath(src.pos.x, src.pos.z, tx, tz) : null;
  } catch (_) {
    path = null;
  }
  for (let k = 0; k < 3; k++) {
    const d = dist + k * 70;
    let ok = false;
    if (path && path.points && path.points.length > 1) ok = alongPath(path.points, d, _ap);
    if (!ok) {
      _ap.x = src.pos.x + fx * d;
      _ap.z = src.pos.z + fz * d;
      _ap.dx = fx;
      _ap.dz = fz;
    }
    let ns = null;
    try {
      ns = G.roads.nearestSegment(_ap.x, _ap.z, 30);
    } catch (_) {
      ns = null;
    }
    if (!ns || !ns.segment) continue;
    const seg = ns.segment;
    if (seg.type === 'runway' || seg.type === 'taxiway' || seg.type === 'dirt') continue;
    const y = G.world ? G.world.groundAt(ns.x, ns.z) : 0;
    if (cameraSees(ns.x, y, ns.z, 10)) continue;
    _ns.segment = seg;
    _ns.x = ns.x;
    _ns.z = ns.z;
    _ns.dx = _ap.dx;
    _ns.dz = _ap.dz;
    return _ns;
  }
  return null;
}

/**
 * placeRoadblock({pos, dir:{x,z}, level, wall}) → roadblock | null. Without pos: on the predicted
 * route ahead of the player. `dir` = the direction the player comes from → goes to (travel).
 */
export function placeRoadblock(opts) {
  const o = opts || {};
  if (!ensureMeshes()) return null;
  const level = Math.max(3, o.level || S.level || 3);
  let x;
  let z;
  let dx;
  let dz;
  let half = 5;
  if (o.pos) {
    x = o.pos.x;
    z = o.pos.z;
    const P = G.player;
    if (o.dir) {
      dx = o.dir.x;
      dz = o.dir.z;
    } else if (P && P.pos) {
      dx = x - P.pos.x;
      dz = z - P.pos.z;
    } else {
      dx = 0;
      dz = 1;
    }
    try {
      const ns = G.roads && G.roads.nearestSegment ? G.roads.nearestSegment(x, z, 30) : null;
      if (ns && ns.segment) {
        half = ns.segment.half || (ns.segment.width ? ns.segment.width / 2 : 5);
        if (o.snap !== false) {
          x = ns.x;
          z = ns.z;
        }
      }
    } catch (_) {
      /* no road */
    }
  } else {
    const spot = predictSpot(o.dist || rnd(170, 230));
    if (!spot) return null;
    x = spot.x;
    z = spot.z;
    dx = spot.dx;
    dz = spot.dz;
    half = spot.segment.half || (spot.segment.width ? spot.segment.width / 2 : 5);
  }
  const dl = Math.hypot(dx, dz) || 1;
  dx /= dl;
  dz /= dl;
  half = Math.max(3.2, Math.min(half, 11));
  const px = -dz; // lateral axis
  const pz = dx;
  const roadYaw = Math.atan2(dx, dz);
  const rb = { id: ++rbSeq, x, y: G.world ? G.world.groundAt(x, z) : 0, z, dx, dz, half, level, cars: [], officers: [], items: [], strip: [], t: 0, standing: false, gone: false, passed: false, v: null, recall: false, wall: !!(o.wall || level >= 6) };
  // vehicles at an angle across the road
  const def = level >= 5 ? 'apc' : level >= 4 ? 'swat_van' : 'police';
  const nCars = half > 7.5 ? 3 : 2;
  for (let i = 0; i < nCars; i++) {
    const lat = nCars === 2 ? (i ? 1 : -1) * half * 0.42 : (i - 1) * half * 0.62;
    // staggered along the road so the angled bodies never overlap
    const along = i % 2 ? 2.1 : -2.1;
    const cx = x + px * lat + dx * along;
    const cz = z + pz * lat + dz * along;
    const yaw = Math.atan2(px, pz) + (i % 2 ? 0.42 : -0.42) + (i === 2 ? Math.PI : 0);
    let v = null;
    try {
      v = G.vehicles.spawn(def, { pos: { x: cx, y: NaN, z: cz }, yaw, parked: true, seed: (Math.random() * 1e9) | 0 });
    } catch (err) {
      reportError(err, 'police', 'roadblock car');
    }
    if (!v) continue;
    v._polUnit = rb;
    v._polBlock = rb;
    v.faction = 'police'; // officers behind it do not shoot their own car to pieces (G.combat)
    if (v.locked) v.locked = false;
    try {
      if (v.siren) v.siren(true);
    } catch (_) {
      /* no siren */
    }
    rb.cars.push(v);
  }
  // edges / sidewalks: barricades (or walls at level 6), cone taper in front
  if (rb.wall) {
    const n = Math.ceil((half * 2 + 5) / WALL_LEN);
    for (let i = 0; i < n; i++) {
      const lat = -half - 2.5 + WALL_LEN / 2 + i * WALL_LEN;
      addItem(rb, 'wall', x + px * lat - dx * 6.4, z + pz * lat - dz * 6.4, roadYaw);
    }
  } else {
    const inner = (nCars === 3 ? half * 0.62 : half * 0.42) + 2.9;
    for (let lat = -half - 2.2; lat <= half + 2.21; lat += 1.95) {
      if (Math.abs(lat) < inner) continue;
      addItem(rb, 'bar', x + px * lat - dx * 4.6, z + pz * lat - dz * 4.6, roadYaw + Math.PI + rnd(-0.06, 0.06));
    }
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k < 5; k++) {
      const along = 32 - k * 3.4;
      const lat = side * (half - 0.4 - k * (half * 0.12));
      addItem(rb, 'cone', x + px * lat - dx * along, z + pz * lat - dz * along, rnd(0, 6.28));
    }
  }
  // spike strip across the carriageway, 14 m before the cars
  const nSp = Math.min(6, Math.ceil((half * 2 - 0.6) / SPIKE_LEN));
  const sx = x - dx * 14;
  const sz = z - dz * 14;
  for (let i = 0; i < nSp; i++) {
    const lat = -((nSp - 1) * SPIKE_LEN) / 2 + i * SPIKE_LEN;
    const it = addItem(rb, 'spike', sx + px * lat, sz + pz * lat, roadYaw);
    if (it) rb.strip.push(it);
  }
  rb.stripX = sx;
  rb.stripZ = sz;
  rb.stripHalf = (nSp * SPIKE_LEN) / 2;
  // guards behind the cars
  const kind = level >= 5 ? 'soldier' : level >= 4 ? 'swat' : 'officer';
  const nOff = level >= 4 ? 3 : 2;
  for (let i = 0; i < nOff; i++) {
    const lat = (i - (nOff - 1) / 2) * half * 0.7;
    const gx = x + px * lat + dx * 3.5;
    const gz = z + pz * lat + dz * 3.5;
    const off = spawnOfficer(kind, { pos: { x: gx, y: NaN, z: gz }, yaw: roadYaw + Math.PI, unit: rb, guard: { x: gx, z: gz } });
    if (off) rb.officers.push(off);
  }
  S.roadblocks.push(rb);
  S.stats.spawned.roadblock++;
  const P = G.player;
  if (P && P.pos) radio('roadblock', x, z, null, true);
  G.events.emit('police:roadblock', { roadblock: rb, pos: { x, y: rb.y, z } });
  return rb;
}

function removeRoadblock(rb, hard) {
  if (rb.gone) return;
  rb.gone = true;
  for (let i = rb.items.length - 1; i >= 0; i--) removeItem(rb.items[i]);
  rb.items.length = 0;
  rb.strip.length = 0;
  const P = G.player;
  for (let i = 0; i < rb.cars.length; i++) {
    const v = rb.cars[i];
    v._polUnit = null;
    v._polBlock = null;
    if (P && P.vehicle === v) continue;
    try {
      if (v.siren) v.siren(false);
      if (G.vehicles && G.vehicles.despawn) G.vehicles.despawn(v);
    } catch (_) {
      /* gone */
    }
  }
  rb.cars.length = 0;
  for (let i = 0; i < rb.officers.length; i++) {
    const o = rb.officers[i];
    if (hard || !o.alive) removeOfficer(o);
    else o.unit = null;
  }
  rb.officers.length = 0;
  const i = S.roadblocks.indexOf(rb);
  if (i >= 0) S.roadblocks.splice(i, 1);
}

export function roadblocksReset() {
  for (let i = S.roadblocks.length - 1; i >= 0; i--) removeRoadblock(S.roadblocks[i], true);
  rbT = 18;
}

/** director hook: a new roadblock ahead of a fleeing car now and then */
export function maybeRoadblock(dt, R, cap) {
  rbT -= dt;
  if (rbT > 0) return;
  const P = G.player;
  let open = 0;
  for (let i = 0; i < S.roadblocks.length; i++) if (!S.roadblocks[i].standing) open++;
  if (open >= cap.block || !P || !P.vehicle || playerSpeed() < 9 || S.state !== 'pursuit') {
    rbT = 3;
    return;
  }
  const rb = placeRoadblock({ level: S.level, wall: !!R.wall });
  rbT = rb ? rnd(32, 45) : 4;
}

// ---------------------------------------------------------------------------------------------
// per tick: spikes, knocked props, lifetime
// ---------------------------------------------------------------------------------------------

function spikeCheck(rb, dt) {
  const list = G.vehicles && G.vehicles.list;
  if (!list || !rb.strip.length) return;
  const px = -rb.dz;
  const pz = rb.dx;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (!v || v._polUnit || v.alive === false || !v.model || !v.model.wheels || !v.pos) continue;
    if (d2(v.pos.x, v.pos.z, rb.stripX, rb.stripZ) > 18 * 18) continue;
    const c = Math.cos(v.yaw || 0);
    const s = Math.sin(v.yaw || 0);
    const band = 0.42 + Math.abs(v.speed || 0) * dt * 0.75;
    const W = v.model.wheels;
    for (let k = 0; k < W.length; k++) {
      const w = W[k];
      if (!w || w.popped || !w.pos) continue;
      const wx = v.pos.x + c * w.pos.x + s * w.pos.z;
      const wz = v.pos.z - s * w.pos.x + c * w.pos.z;
      const a = (wx - rb.stripX) * rb.dx + (wz - rb.stripZ) * rb.dz;
      const b = (wx - rb.stripX) * px + (wz - rb.stripZ) * pz;
      if (Math.abs(a) < band && Math.abs(b) < rb.stripHalf) {
        try {
          v.popTire(k);
        } catch (err) {
          reportError(err, 'police', 'popTire');
        }
        S.stats.spikes++;
        if (G.audio) G.audio.play('hit_metal', { pos: v.pos, volume: 0.8, pitch: 1.4 });
        if (G.particles && G.particles.emit) G.particles.emit('spark', _p.set(wx, v.pos.y + 0.1, wz), { count: 8 });
        G.events.emit('police:spikes', { vehicle: v, wheel: k });
      }
    }
  }
}

/** vehicles knock barricades / cones flying */
function knockCheck(rb) {
  const list = G.vehicles && G.vehicles.list;
  if (!list) return;
  for (let i = 0; i < rb.items.length; i++) {
    const it = rb.items[i];
    if (it.knocked || (it.kind !== 'bar' && it.kind !== 'cone')) continue;
    for (let k = 0; k < list.length; k++) {
      const v = list[k];
      if (!v || !v.pos || v._polBlock === rb) continue;
      const sp = Math.abs(v.speed || 0);
      if (sp < 2.5) continue;
      const r = (v.halfLength || 2.3) * 0.8 + (it.kind === 'bar' ? 0.9 : 0.35);
      if (d2(v.pos.x, v.pos.z, it.x, it.z) > r * r) continue;
      const vel = v.velocity;
      it.knocked = true;
      it.t = 0;
      it.vx = (vel ? vel.x : 0) * 0.75 + rnd(-1.5, 1.5);
      it.vz = (vel ? vel.z : 0) * 0.75 + rnd(-1.5, 1.5);
      it.vy = 2.5 + sp * 0.18;
      it.spin = rnd(-8, 8);
      if (G.audio) G.audio.play(it.kind === 'bar' ? 'hit_wood' : 'hit_body', { pos: it, volume: 0.7 });
      break;
    }
  }
}

function animateItems(dt) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it.knocked) continue;
    it.t += dt;
    if (it.t > 6) {
      // lies there; stop animating
      continue;
    }
    const gy = G.world ? G.world.groundAt(it.x, it.z) : 0;
    it.vy -= 14.7 * dt;
    it.x += it.vx * dt;
    it.y += it.vy * dt;
    it.z += it.vz * dt;
    it.yaw += it.spin * dt;
    it.rx = Math.min(Math.PI / 2, it.rx + Math.abs(it.spin) * dt * 0.6);
    if (it.y < gy + (it.kind === 'bar' ? 0.06 : 0.05)) {
      it.y = gy + (it.kind === 'bar' ? 0.06 : 0.05);
      it.vy = Math.abs(it.vy) * 0.25;
      it.vx *= 0.55;
      it.vz *= 0.55;
      it.spin *= 0.5;
      if (Math.hypot(it.vx, it.vz) < 0.3) it.t = Math.max(it.t, 5.5);
    }
    setInst(it.kind, it.slot, it.x, it.y, it.z, it.yaw, it.rx, 0);
  }
}

export function roadblocksTick(dt) {
  if (!meshes) return;
  blinkT += dt;
  meshes.lamp.material.emissiveIntensity = Math.floor(blinkT * 2.2) % 2 ? 0.25 : 4;
  animateItems(dt);
  if (!S.roadblocks.length) return;
  const P = G.player;
  if (!P || !P.pos) return;
  for (let i = S.roadblocks.length - 1; i >= 0; i--) {
    const rb = S.roadblocks[i];
    rb.t += dt;
    const dd = d2(rb.x, rb.z, P.pos.x, P.pos.z);
    if (dd < 90 * 90) {
      spikeCheck(rb, dt);
      knockCheck(rb);
    }
    // passed: the player is beyond the line (in the travel direction)
    const along = (P.pos.x - rb.x) * rb.dx + (P.pos.z - rb.z) * rb.dz;
    if (along > 20) rb.passed = true;
    if (!rb.standing && (S.level < 3 || (rb.passed && dd > 160 * 160) || rb.t > 150 || dd > 600 * 600)) rb.standing = true;
    // the player stole a roadblock car
    for (let k = rb.cars.length - 1; k >= 0; k--) {
      const v = rb.cars[k];
      if (v.driver === P) {
        v._polUnit = null;
        v._polBlock = null;
        rb.cars.splice(k, 1);
      }
    }
    if (rb.standing && (dd > 300 * 300 || ((dd > 70 * 70 || rb.t > 200) && !cameraSees(rb.x, rb.y, rb.z, rb.half + 4)))) removeRoadblock(rb, false);
  }
}
