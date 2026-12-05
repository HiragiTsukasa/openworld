// MUGEN CITY — armed variants of the air / sea craft (module vspecial).
//
// * attack helicopter: stub wings + two rocket pods (ロケット, attack, 2-round salvos, 14 rounds,
//   6 s reload) and a chin gun that swings toward the aim inside ±70° (機関砲, special1 / aim)
// * armed jet: four wing missiles (ミサイル, homing on a locked vehicle in a 20° nose cone) +
//   nose cannon; one trigger: tap = missile, hold = cannon (aim = cannon on desktop)
// * armed boat: bow gun (AI / desktop aim)
//
// Made by the class controllers when `def.flags.armed` or the spawn opts `{armed: true}`;
// police_heli / news_heli stay unarmed (searchlight only). Every craft gets `vehicle.weapons`
// (empty when unarmed) so AI code has one path: `vehicle.weaponSet.setAimTarget(e)` +
// `vehicle.weapons[i].fire()`.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G } from '../../core/game.js';
import { WeaponSet } from './vs_weapons.js';

const UNARMED = new Set(['police_heli', 'news_heli']);

/** the craft spawns armed */
export function wantsArmed(v, opts) {
  const def = v.def || {};
  if (UNARMED.has(def.id)) return false;
  return !!((def.flags && def.flags.armed) || (opts && opts.armed));
}

/** unarmed craft: an empty weapon list (one code path for the AI) */
export function noWeapons(v) {
  if (!Array.isArray(v.weapons)) v.weapons = [];
}

// shared kit meshes (built once, never disposed: a handful of small buffers)
let kitMat = null;
let heliKitGeo = null;
let heliGunGeo = null;
let missileGeo = null;

function material() {
  if (!kitMat) kitMat = new THREE.MeshStandardMaterial({ color: 0x3a4135, roughness: 0.7, metalness: 0.35 });
  return kitMat;
}

function box(w, h, d, x, y, z, rz) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function cyl(r0, r1, len, x, y, z, seg) {
  const g = new THREE.CylinderGeometry(r0, r1, len, seg || 10);
  g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function merged(list) {
  const out = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  return out;
}

/** heli kit in model space (dims: helicopter 10.2 × 2.4 × 3.2) */
const HELI = { wingY: 1.22, wingZ: 0.5, podX: 1.62, podY: 0.98, podZ: 0.55, podLen: 1.55, gunY: 0.5, gunZ: 2.35 };

function buildHeliGeo() {
  const H = HELI;
  const parts = [];
  for (const s of [1, -1]) {
    parts.push(box(1.35, 0.07, 0.8, s * 1.1, H.wingY, H.wingZ, s * -0.07));
    parts.push(box(0.07, 0.2, 0.45, s * H.podX, H.podY + 0.16, H.podZ));
    parts.push(cyl(0.18, 0.18, H.podLen, s * H.podX, H.podY, H.podZ, 12));
    parts.push(cyl(0.12, 0.18, 0.12, s * H.podX, H.podY, H.podZ + H.podLen / 2 + 0.06, 12));
  }
  heliKitGeo = merged(parts);
  heliGunGeo = merged([box(0.34, 0.26, 0.34, 0, 0, 0), cyl(0.05, 0.05, 1.0, 0, -0.02, 0.6, 8), cyl(0.07, 0.07, 0.16, 0, -0.02, 1.08, 8)]);
}

function buildMissileGeo() {
  missileGeo = merged([
    cyl(0.1, 0.1, 2.1, 0, 0, 0, 10),
    cyl(0.001, 0.1, 0.3, 0, 0, 1.2, 10),
    box(0.42, 0.02, 0.22, 0, 0, -0.9),
    box(0.02, 0.42, 0.22, 0, 0, -0.9),
    box(0.04, 0.16, 0.5, 0, 0.13, 0),
  ]);
}

function mesh(geo) {
  const m = new THREE.Mesh(geo, material());
  m.castShadow = true;
  m.receiveShadow = false;
  return m;
}

const _l = new THREE.Vector3();
const _q = new THREE.Vector3();

/** fills a controller HUD with the primary / secondary weapon state */
export function weaponHud(hud, ws) {
  if (!hud || !ws) return;
  const a = ws.list[0];
  const b = ws.list[1];
  hud.weapon = a ? a.id : '';
  hud.weaponName = a ? a.name : '';
  hud.reload = a ? a.progress : 1;
  hud.ammo = a ? a.ammo : 0;
  hud.weapon2 = b ? b.id : '';
  hud.reload2 = b ? b.progress : 1;
  hud.ammo2 = b ? b.ammo : 0;
}

/** clears the HUD weapon fields */
function clearHud(hud) {
  if (!hud) return;
  hud.weapon = '';
  hud.weaponName = '';
  hud.weapon2 = '';
}

// ---------------------------------------------------------------------------------------------
// attack helicopter

export class HeliArms {
  constructor(ctl, v) {
    this.ctl = ctl;
    this.v = v;
    if (!heliKitGeo) buildHeliGeo();
    this.kit = mesh(heliKitGeo);
    this.kit.name = 'armedKit';
    this.gun = mesh(heliGunGeo);
    this.gun.name = 'chinGun';
    this.gun.rotation.order = 'YXZ';
    this.gun.position.set(0, HELI.gunY, HELI.gunZ);
    const grp = v.model && v.model.group;
    if (grp) {
      grp.add(this.kit);
      grp.add(this.gun);
    }
    this.gunYaw = 0;
    this.gunPitch = 0.1;
    const f = ctl.f;
    const H = HELI;
    const ws = new WeaponSet(v, {
      bind: { primary: ['attack'], secondary: ['special1', 'aim'] },
      labels: { attack: { label: 'ロケット', icon: 'rocket' }, special1: { label: '機関砲', icon: 'aim' } },
      hide: ['aim'],
      playerSeats: [0, 1],
      sight: 'air',
    });
    this.ws = ws;
    let side = 1;
    ws.add({
      id: 'heli_rockets', name: 'ロケット', kind: 'proj', proj: 'rocket', rate: 7, salvo: 2, salvoGap: 0.13, magazine: 14, reload: 6,
      aim: 'fixed', cone: 0.28, flash: 1.1, sound: 'rocket', smoke: 4, smokeScale: 1.2, loud: 200,
      mount: (o, d) => {
        side = -side;
        f.point(side * H.podX, H.podY, H.podZ + H.podLen / 2 + 0.2, o);
        f.toWorld(0, -0.05, 1, d).normalize();
        return Number.isFinite(o.x) && Number.isFinite(d.x);
      },
    });
    ws.add({
      id: 'heli_gun', name: '機関砲', kind: 'hitscan', gun: 'minigun', rate: 12, auto: true, aim: 'free', cone: 1.2, spread: 0.012, tracer: 3, range: 650, flash: 0.6, loud: 120,
      mount: (o, d) => {
        // muzzle of the swivelling barrel (model space → world)
        const cy = Math.cos(this.gunYaw);
        const sy = Math.sin(this.gunYaw);
        const cp = Math.cos(this.gunPitch);
        const sp = Math.sin(this.gunPitch);
        _l.set(sy * cp, -sp, cy * cp);
        f.point(H.gunX || 0, H.gunY - 0.02, H.gunZ, o);
        f.toWorld(_l.x, _l.y, _l.z, d).normalize();
        o.addScaledVector(d, 1.15);
        return Number.isFinite(o.x) && Number.isFinite(d.x);
      },
    });
  }

  update(dt) {
    const v = this.v;
    const ws = this.ws;
    const f = this.ctl.f;
    // chin gun follows the aim point (inside its cone), else trails forward
    let ty = 0;
    let tp = 0.12;
    if (ws.aimValid && !v.wrecked && (v.driver || ws.instigator())) {
      f.point(0, HELI.gunY, HELI.gunZ, _q);
      _q.subVectors(ws.aimPoint, _q);
      const lx = _q.dot(f.ax);
      const ly = _q.dot(f.ay);
      const lz = _q.dot(f.az);
      ty = Math.max(-1.2, Math.min(1.2, Math.atan2(lx, lz)));
      tp = Math.max(-0.25, Math.min(1.1, -Math.atan2(ly, Math.hypot(lx, lz))));
    }
    const k = Math.min(1, dt * 6);
    this.gunYaw += (ty - this.gunYaw) * k;
    this.gunPitch += (tp - this.gunPitch) * k;
    this.gun.rotation.y = this.gunYaw;
    this.gun.rotation.x = this.gunPitch;
    weaponHud(this.ctl.hud, ws);
  }

  stop() {
    this.ws.stopAll();
  }

  dispose() {
    if (this.kit.parent) this.kit.parent.remove(this.kit);
    if (this.gun.parent) this.gun.parent.remove(this.gun);
    this.ws.dispose();
    clearHud(this.ctl.hud);
  }
}

// ---------------------------------------------------------------------------------------------
// armed jet

const JET_RAILS = [
  [3.2, 0.98, -0.45],
  [-3.2, 0.98, -0.45],
  [4.8, 1.12, -1.0],
  [-4.8, 1.12, -1.0],
];
const _cand = [];

/** best vehicle inside the nose cone (dot ≥ cosCone) within range → entity | null */
export function findLock(v, f, range, cosCone) {
  const vs = G.vehicles;
  if (!vs || typeof vs.inRadius !== 'function') return null;
  _cand.length = 0;
  try {
    vs.inRadius(v.pos, range, _cand);
  } catch (_) {
    _cand.length = 0;
  }
  let best = null;
  let bestS = -Infinity;
  for (let i = 0; i < _cand.length; i++) {
    const o = _cand[i];
    if (o === v || !o.alive || o.wrecked) continue;
    _q.subVectors(o.pos, v.pos);
    const d = _q.length();
    if (d < 30) continue;
    const c = _q.dot(f.az) / d;
    if (c < cosCone) continue;
    const s = c * 2 - d / range + (o.def && (o.def.class === 'heli' || o.def.class === 'plane') ? 0.3 : 0);
    if (s > bestS) {
      bestS = s;
      best = o;
    }
  }
  _cand.length = 0;
  return best;
}

export class JetArms {
  constructor(ctl, v) {
    this.ctl = ctl;
    this.v = v;
    if (!missileGeo) buildMissileGeo();
    this.missiles = [];
    const grp = v.model && v.model.group;
    for (const r of JET_RAILS) {
      const m = mesh(missileGeo);
      m.position.set(r[0], r[1], r[2]);
      if (grp) grp.add(m);
      this.missiles.push(m);
    }
    this.lock = null;
    this.lockT = 0;
    this.scanT = 0;
    const f = ctl.f;
    const L = v.def.dims.length;
    const ws = new WeaponSet(v, {
      bind: { primary: ['attack'], secondary: ['aim'] },
      labels: { attack: { label: 'ミサイル / 機関砲', icon: 'rocket' } },
      playerSeats: [0, 1],
      sight: 'air',
      tapHold: true,
    });
    this.ws = ws;
    ws.add({
      id: 'jet_missile', name: 'ミサイル', kind: 'proj', proj: 'missile', rate: 1.6, magazine: 4, reload: 9, aim: 'fixed', cone: 0.05, flash: 0.9, sound: 'rocket', pitch: 0.8, smoke: 6, smokeScale: 1.4, loud: 220,
      mount: (o, d) => {
        const n = 4 - Math.max(0, Math.min(4, this.ws.list[0] ? this.ws.list[0].ammo : 4));
        const r = JET_RAILS[n % 4];
        f.point(r[0], r[1] - 0.15, r[2] + 1.2, o);
        o.addScaledVector(f.vel, 1 / 60);
        f.toWorld(0, -0.02, 1, d).normalize();
        ws.lockTarget = this.lock;
        return Number.isFinite(o.x) && Number.isFinite(d.x);
      },
    });
    ws.add({
      id: 'jet_gun', name: '機関砲', kind: 'hitscan', gun: 'minigun', rate: 18, auto: true, aim: 'fixed', cone: 0.06, spread: 0.008, tracer: 2, range: 900, flash: 0.8, loud: 140,
      mount: (o, d) => {
        f.point(0.55, 1.55, L / 2 - 0.6, o);
        o.addScaledVector(f.vel, 1 / 60);
        f.toWorld(0, 0, 1, d);
        o.addScaledVector(d, 1.2);
        return Number.isFinite(o.x) && Number.isFinite(d.x);
      },
    });
  }

  update(dt) {
    const v = this.v;
    const ws = this.ws;
    // lock: the player's / AI's target if it is a vehicle, else the best one in the nose cone
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 0.3;
      const t = ws.aimTarget;
      this.lock = t && t.type === 'vehicle' && t.alive ? t : v.driver || ws.instigator() ? findLock(v, this.ctl.f, 1400, 0.94) : null;
    }
    this.lockT = this.lock ? Math.min(1, this.lockT + dt) : 0;
    ws.lockTarget = this.lockT > 0.6 ? this.lock : null;
    // missiles left on the rails
    const w = ws.list[0];
    const left = w ? (w.reloading > 0 ? 0 : w.ammo) : 4;
    for (let i = 0; i < this.missiles.length; i++) this.missiles[i].visible = i >= 4 - left;
    weaponHud(this.ctl.hud, ws);
    if (this.ctl.hud) this.ctl.hud.lock = ws.lockTarget ? 1 : this.lockT;
  }

  stop() {
    this.ws.stopAll();
  }

  dispose() {
    for (const m of this.missiles) if (m.parent) m.parent.remove(m);
    this.missiles.length = 0;
    this.ws.dispose();
    clearHud(this.ctl.hud);
  }
}

// ---------------------------------------------------------------------------------------------
// armed boat: bow gun (AI / desktop aim)

export class BoatArms {
  constructor(ctl, v) {
    this.ctl = ctl;
    this.v = v;
    const L = v.def.dims.length;
    const H = v.def.dims.height;
    const ws = new WeaponSet(v, { bind: { primary: [], secondary: ['aim'] }, playerSeats: [0, 1], sight: 'gun' });
    this.ws = ws;
    ws.add({
      id: 'boat_gun', name: '機関銃', kind: 'hitscan', gun: 'minigun', rate: 9, auto: true, aim: 'free', cone: 1.5, spread: 0.014, tracer: 3, range: 450, flash: 0.6, loud: 110,
      mount: (o, d) => {
        const vv = this.v;
        _q.set(0, H * 0.75, L * 0.36);
        o.copy(_q).applyQuaternion(vv.quat || vv.model.group.quaternion).add(vv.pos);
        d.set(0, 0, 1).applyQuaternion(vv.quat || vv.model.group.quaternion);
        return Number.isFinite(o.x) && Number.isFinite(d.x);
      },
    });
  }

  update() {
    weaponHud(this.ctl.hud, this.ws);
  }

  stop() {
    this.ws.stopAll();
  }

  dispose() {
    this.ws.dispose();
    clearHud(this.ctl.hud);
  }
}
