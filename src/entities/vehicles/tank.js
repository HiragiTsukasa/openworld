// MUGEN CITY — tracked / skid-steer armour (class controller 'tank', module vspecial): tank
// 「鉄牛」 and the 8×8 apc 「岩亀」. Also registers the hover car and UFO controllers (hover.js,
// ufo.js) and the vehicle weapons system (vs_weapons.js).
//
// Drivetrain: a free Rapier body carried by raycast suspension points (tank: 5 per track,
// apc: one per wheel; spring + damper + bump stop along the hull's down axis), traction at the
// contact patch: a speed controller limited by engine power and µ·N, strong lateral grip and a
// yaw-rate controller → neutral steer on the spot, realistic acceleration on slopes, 44 t of
// shove. Cars under the tracks are crushed ('crush' damage, roof flattened, the hull rides over
// them on their crumpling height); people under the tracks too; props / trees / fences in the
// swept path break (G.props / G.vegetation break hooks, G.destruction).
// Turret: slews toward the camera aim (player) or `weaponSet.aimTarget` (AI) with a rate limit,
// barrel elevation solves the shell's ballistic arc. Weapons (vs_weapons.js): tank cannon (shell
// with drop → G.combat.explode, recoil, flash / smoke / dust, 4.5 s reload) + coaxial MG; apc
// autocannon (30-round magazine) + coaxial MG. vehicle.weapons = [{id, fire(target?), …}].
// APC: amphibious (hull buoyancy + water-jets, trim vane), 6 seats, rear ramp.
//
// Telemetry for the engine audio, `_tracks` clatter, dust / exhaust fx, track scroll, hatches
// (driver / commander open while crewed), vehicle.hud, vehicle.cameraHints.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../../core/game.js';
import {
  GRAV, GB, BodyFrame, clamp, clamp01, approach, wrapPi, rateImpulse, impulseAt, impulse, inertiaOf, makeHud, compass,
  isPlayerDriver, camDist2, burst, play, stimulus, live, waterLevelAt, stopHandle,
} from './vs_common.js';
import { FxSet } from './vs_fx.js';
import { Hydro } from './vs_hydro.js';
import { WeaponSet, ballisticDir, PROJECTILES } from './vs_weapons.js';
import { HoverController } from './hover.js';
import { UfoController } from './ufo.js';

/** solver-group bit of tank hulls (crushed cars stop generating contacts with it) */
const TANK_BIT = 0x8000;
const DEFAULT_SOLVER = 0xffffffff;
const CRUSHED_SOLVER = ((0xffff << 16) | (0xffff & ~TANK_BIT)) >>> 0;
const RAY_GROUPS = GB.TERRAIN | GB.STATIC;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _tf = new THREE.Vector3();
const _tl = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _inv = new THREE.Matrix4();
const _rayOpts = { groups: RAY_GROUPS, excludeBody: null };
const _near = [];
/** crushed (flattened) cars: their model is restored once they are repaired (health back up) */
const flattened = new Set();
let flatT = 0;
function tickFlattened(dt) {
  flatT += dt;
  if (flatT < 1 || !flattened.size) return;
  flatT = 0;
  for (const o of flattened) {
    if (!o.alive || !o.model || !o.model.group) {
      flattened.delete(o);
      continue;
    }
    const max = o.maxHealth || 1000;
    if (!o.wrecked && o.health >= max * 0.95) {
      o.model.group.scale.y = 1;
      flattened.delete(o);
    }
  }
}
const _ents = [];
const _eo = { dir: null, count: 8, scale: 1, velocity: null, color: null, speed: 1, life: 1 };
const _info = { type: 'crush', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: '' };
const _hydroFrame = null;

function living(e) {
  return (e.type === 'npc' || e.type === 'animal' || e.type === 'player') && e.alive !== false;
}

function fxCall(name, a, b, c, d) {
  const fx = G.fx;
  if (!fx || typeof fx[name] !== 'function') return null;
  try {
    return fx[name](a, b, c, d);
  } catch (_) {
    return null;
  }
}

/** world-space point of an Object3D in model space (group must be current) */
function modelPos(model, obj, out, fallback) {
  if (!obj || !obj.getWorldPosition) return out.set(fallback[0], fallback[1], fallback[2]);
  model.group.updateMatrixWorld(true);
  _inv.copy(model.group.matrixWorld).invert();
  return obj.getWorldPosition(out).applyMatrix4(_inv);
}

/** 2D separating-axis test: rect A (centre 0, half ax / az, axes x / z) vs rect B */
function rectsOverlap(hax, haz, bx, bz, bcos, bsin, hbx, hbz) {
  // B's axes in A's frame: u = (bcos, bsin) (B's +x), w = (-bsin, bcos) (B's +z)
  const ux = bcos;
  const uz = bsin;
  const wx = -bsin;
  const wz = bcos;
  // A's axes
  if (Math.abs(bx) > hax + Math.abs(ux) * hbx + Math.abs(wx) * hbz) return false;
  if (Math.abs(bz) > haz + Math.abs(uz) * hbx + Math.abs(wz) * hbz) return false;
  // B's axes
  if (Math.abs(bx * ux + bz * uz) > hbx + hax * Math.abs(ux) + haz * Math.abs(uz)) return false;
  if (Math.abs(bx * wx + bz * wz) > hbz + hax * Math.abs(wx) + haz * Math.abs(wz)) return false;
  return true;
}

export class TankController {
  constructor(vehicle) {
    this.v = vehicle;
    this.__inited = false;
  }

  init(vehicle, opts) {
    if (this.__inited) return;
    this.__inited = true;
    const v = vehicle || this.v;
    this.v = v;
    const def = v.def;
    const d = def.dims;
    const model = v.model;
    const parts = model.parts || {};
    const body = v.body;
    this.apc = def.body === 'apc' || def.id === 'apc';
    this.f = new BodyFrame();
    this.f.read(body);
    this.mass = def.mass;
    this.vmax = Math.max(5, def.maxSpeed || 17);
    this.vrev = this.vmax * (this.apc ? 0.45 : 0.4);
    this.accel = def.accel || 2.4;
    this.turnRate = this.apc ? 0.9 : 0.68;
    this.mu = 0.95;
    this.muLat = this.apc ? 0.85 : 1.0;
    this.power = this.mass * this.accel * (this.apc ? 7 : 5.5); // W
    // ---- suspension points (model space) --------------------------------------------------------
    this.pts = [];
    const sag = this.apc ? 0.1 : 0.07;
    this.sag = sag;
    if (this.apc && model.wheels && model.wheels.length) {
      for (let i = 0; i < model.wheels.length; i++) {
        const w = model.wheels[i];
        const r = w.radius || 0.55;
        const top = (w.pos ? w.pos.y : r) + 0.8;
        this.pts.push(this._pt(w.pos ? w.pos.x : 0, w.pos ? w.pos.z : 0, top, top + sag, w));
      }
    } else {
      const tx = d.width / 2 - 0.35;
      const n = 5;
      const z0 = -d.length * 0.36;
      const z1 = d.length * 0.36;
      for (let s = -1; s <= 1; s += 2) {
        for (let i = 0; i < n; i++) {
          const z = z0 + ((z1 - z0) * i) / (n - 1);
          this.pts.push(this._pt(s * tx, z, 1.55, 1.55 + sag, null));
        }
      }
    }
    const np = this.pts.length;
    this.k = (this.mass * GRAV) / np / sag;
    this.c = 2 * 0.55 * Math.sqrt((this.k * this.mass) / np);
    this.travel = this.apc ? 0.32 : 0.36;
    this.halfTrack = this.apc ? 1.15 : d.width / 2 - 0.35;
    // ---- body / colliders -------------------------------------------------------------------------
    if (!this.apc) this._raiseHull();
    this._solverGroups(body, ((TANK_BIT << 16) | 0xffff) >>> 0);
    try {
      body.enableCcd(true);
    } catch (_) {
      /* old rapier */
    }
    if (body.setLinearDamping) body.setLinearDamping(0.05);
    if (body.setAngularDamping) body.setAngularDamping(0.6);
    this.I = inertiaOf(body, def.mass);
    // ---- turret geometry ---------------------------------------------------------------------------
    this.turretYaw = 0;
    this.barrelPitch = 0;
    this.pitchMin = this.apc ? -0.14 : -0.12;
    this.pitchMax = this.apc ? 0.95 : 0.34;
    this.slew = this.apc ? 1.25 : 0.62; // rad/s
    this.elev = this.apc ? 0.9 : 0.32;
    this.TP = new THREE.Vector3();
    this.BP = new THREE.Vector3();
    this.MZ = new THREE.Vector3();
    this.CX = new THREE.Vector3();
    const mz = model.muzzle || [0, d.height * 0.8, d.length * 0.8];
    modelPos(model, parts.turret, this.TP, [0, d.height * 0.65, 0]);
    modelPos(model, parts.barrel, this.BP, [0, mz[1], this.TP.z + 1]);
    if (parts.muzzle) modelPos(model, parts.muzzle, this.MZ, mz);
    else this.MZ.set(mz[0], mz[1], mz[2]);
    this.CX.set(this.BP.x + (this.apc ? -0.32 : 0.36), this.BP.y + 0.05, this.BP.z + 0.9);
    this.barrelZ = parts.barrel ? parts.barrel.position.z : 0;
    this.recoilT = 0;
    this.aimYaw = 0;
    this.aimPitch = 0;
    // ---- weapons --------------------------------------------------------------------------------
    const mountMain = (o, dir) => this._mount(this.MZ, o, dir);
    const mountCoax = (o, dir) => this._mount(this.CX, o, dir);
    this.ws = new WeaponSet(v, {
      bind: { primary: ['attack'], secondary: ['special1', 'aim'] },
      labels: { attack: { label: this.apc ? '機関砲' : '砲撃', icon: 'aim' }, special1: { label: '機銃', icon: 'aim' } },
      hide: ['aim'],
      playerSeats: [0, 1],
      sight: 'gun',
    });
    if (this.apc) {
      this.ws.add({ id: 'apc_cannon', name: '機関砲', kind: 'proj', proj: 'ac', rate: 4, magazine: 30, reload: 4, auto: true, aim: 'turret', mount: mountMain, flash: 1.3, sound: 'gun_sniper', pitch: 0.75, smoke: 3, smokeScale: 1, loud: 160, recoil: (w, o, dir) => this._recoil(dir, 1800, 0.08) });
    } else {
      this.ws.add({ id: 'tank_cannon', name: '主砲', kind: 'proj', proj: 'shell', rate: 1, reload: 4.5, aim: 'turret', mount: mountMain, flash: 3.4, sound: 'tank_fire', smoke: 14, smokeScale: 2.6, smokeSpeed: 6, loud: 320, recoil: (w, o, dir) => this._cannonFx(o, dir) });
    }
    this.ws.add({ id: 'coax_mg', name: '機銃', kind: 'hitscan', gun: 'minigun', rate: 11, auto: true, aim: 'turret', spread: 0.009, tracer: 3, range: 380, mount: mountCoax, flash: 0.5, loud: 90 });
    this.aimOk = false;
    this.ws.aligned = () => {
      this.ws.updateAim();
      if (!this._solve()) return false;
      return Math.abs(wrapPi(this.aimYaw - this.turretYaw)) < 0.018 && Math.abs(this.aimPitch - this.barrelPitch) < 0.012;
    };
    this.shellSpeed = PROJECTILES[this.apc ? 'ac' : 'shell'].speed;
    // ---- seats: the apc carries 6 -------------------------------------------------------------------
    if (this.apc && v.seats && v.seats.length < 6) {
      const add = [[-0.5, 0.75, -2.35], [0.5, 0.75, -2.35]];
      for (let i = 0; i < add.length && v.seats.length < 6; i++) v.seats.push({ pos: new THREE.Vector3(add[i][0], add[i][1], add[i][2]), role: 'passenger', occupant: null, door: -1 });
    }
    // ---- amphibious -----------------------------------------------------------------------------
    this.handlesWater = !!(def.flags && def.flags.amphibious);
    this.hydro = this.handlesWater ? new Hydro(v, { waterline: model.waterline || 1.12 }) : null;
    this.swimming = false;
    // ---- state / telemetry ----------------------------------------------------------------------
    this.rpm = 0;
    this.rpmAbs = 0;
    this.load = 0;
    this.gear = 1;
    this.airborne = false;
    this.braking = false;
    this.reversing = false;
    this.boost = 0;
    this.boosting = false;
    this.grounded = false;
    this.contacts = 0;
    this.u = 0;
    this.wy = 0;
    this.trackL = 0;
    this.trackR = 0;
    this.trackSpeedL = 0;
    this.trackSpeedR = 0;
    this.slipping = false;
    this.crushed = new Map(); // vehicle → record
    this.crushCount = 0;
    this.lastCrushed = null;
    this.hits = new Map(); // living entity → last crush time
    this.scanK = 0;
    this.breakT = 0;
    this.steerVis = 0;
    this.joints = { hatchD: 0, hatch: 0, ramp: 0, trim: 0 };
    this.rampT = 0;
    this.fx = new FxSet();
    this.trackSnd = null;
    this.prevThrottle = 0;
    this.hud = makeHud();
    this.hud.gear = 1;
    this.hud.speed = 0;
    this.hud.turret = 0;
    this.hud.weapon = '';
    this.hud.reload = 1;
    this.hud.ammo = Infinity;
    v.hud = this.hud;
    v.cameraHints = { dist: this.apc ? 9 : 10, height: 3.2, pitch: 0.22, lag: 0, fov: 64, turret: true };
    live.add(this);
  }

  _pt(x, z, top, free, wheel) {
    return {
      x, z, top, free, wheel,
      comp: 0, contact: false, N: 0, sy: 0,
      restY: wheel && wheel.pivot ? wheel.pivot.position.y : 0,
      spin: 0,
    };
  }

  /** tank hull boxes start above the track bottoms (the suspension rays carry the hull) */
  _raiseHull() {
    const v = this.v;
    const body = v.body;
    const cols = v.model.colliders || [];
    const def = v.def;
    const d = def.dims;
    for (let i = 0; i < body.numColliders() && i < cols.length; i++) {
      const mc = cols[i];
      if (!mc || mc.shape !== 'box' || !mc.half) continue;
      const h = mc.half;
      const o = mc.offset || [0, 0, 0];
      const bottom = o[1] - h[1];
      const top = o[1] + h[1];
      if (bottom > 0.3 || top < 0.9) continue;
      const nb = 0.4;
      const hy = (top - nb) / 2;
      const oy = (top + nb) / 2;
      const br = Math.min(0.07, h[0] * 0.3, hy * 0.3, h[2] * 0.3);
      try {
        const c = body.collider(i);
        c.setHalfExtents({ x: h[0] - (br > 0.01 ? br : 0), y: hy - (br > 0.01 ? br : 0), z: h[2] - (br > 0.01 ? br : 0) });
        c.setTranslationWrtParent({ x: o[0], y: oy, z: o[2] });
        if (i === 0) {
          const m = def.mass;
          const comY = d.height * 0.34;
          const hh = d.height * 0.7;
          const w = d.width;
          const l = d.length;
          c.setMassProperties(m, { x: -o[0], y: comY - oy, z: -o[2] }, { x: (m * (hh * hh + l * l)) / 12, y: (m * (w * w + l * l)) / 12, z: (m * (w * w + hh * hh)) / 12 }, { x: 0, y: 0, z: 0, w: 1 });
        }
      } catch (err) {
        reportError(err, 'vehicleTank', 'raiseHull');
      }
    }
    try {
      body.recomputeMassPropertiesFromColliders();
    } catch (_) {
      /* old rapier */
    }
  }

  _solverGroups(body, g) {
    try {
      for (let i = 0; i < body.numColliders(); i++) body.collider(i).setSolverGroups(g);
    } catch (_) {
      /* rapier problem */
    }
  }

  // ---- turret / weapons -----------------------------------------------------------------------

  /** world muzzle point of model-space rest point P (turret yaw + barrel pitch) + barrel dir */
  _mount(P, out, dir) {
    const f = this.f;
    const ty = this.turretYaw;
    const bp = this.barrelPitch;
    // rel = P − BP rotated about X by −bp (raises the barrel)
    let rx = P.x - this.BP.x;
    let ry = P.y - this.BP.y;
    let rz = P.z - this.BP.z;
    const cb = Math.cos(bp);
    const sb = Math.sin(bp);
    const ry2 = ry * cb + rz * sb;
    const rz2 = -ry * sb + rz * cb;
    ry = ry2;
    rz = rz2;
    // + BP − TP, rotate about Y by ty
    let px = rx + this.BP.x - this.TP.x;
    const py = ry + this.BP.y - this.TP.y;
    let pz = rz + this.BP.z - this.TP.z;
    const cy = Math.cos(ty);
    const sy = Math.sin(ty);
    const px2 = px * cy + pz * sy;
    const pz2 = -px * sy + pz * cy;
    px = px2;
    pz = pz2;
    f.point(px + this.TP.x, py + this.TP.y, pz + this.TP.z, out);
    f.toWorld(Math.sin(ty) * cb, sb, Math.cos(ty) * cb, dir).normalize();
    return Number.isFinite(out.x) && Number.isFinite(dir.x);
  }

  _recoil(dir, J, kick) {
    const f = this.f;
    f.point(this.TP.x, this.TP.y + 0.3, this.TP.z, _p);
    impulseAt(this.v.body, -dir.x * J, -dir.y * J * 0.3, -dir.z * J, _p);
    this.recoilT = Math.max(this.recoilT, kick);
  }

  _cannonFx(o, dir) {
    const v = this.v;
    this._recoil(dir, 32000, 1);
    // muzzle brake side jets + ground blast ring
    const f = this.f;
    _eo.velocity = null;
    _eo.color = null;
    _w.crossVectors(dir, f.ay).normalize();
    _eo.dir = _w;
    _eo.count = 7;
    _eo.scale = 1.9;
    _eo.speed = 3.5;
    burst('smoke', o, _eo);
    _w.negate();
    burst('smoke', o, _eo);
    // fire tongue out of the muzzle
    _eo.dir = dir;
    _eo.count = 10;
    _eo.scale = 1.8;
    _eo.speed = 2.2;
    _eo.life = 0.6;
    burst('flame_jet', o, _eo);
    _eo.life = 1;
    _eo.speed = 1;
    const gy = G.world && G.world.groundAt ? G.world.groundAt(o.x, o.z) : v.pos.y;
    if (Number.isFinite(gy) && o.y - gy < 4.5) {
      _p.set(o.x, gy + 0.1, o.z);
      _eo.dir = null;
      _eo.count = 18;
      _eo.scale = 2.6;
      _eo.speed = 2;
      burst('dust', _p, _eo);
      _eo.speed = 1;
    }
    const player = G.player && G.player.vehicle === v;
    fxCall('shake', player ? 0.55 : 0.35, o);
    if (player && G.cameraRig && typeof G.cameraRig.kick === 'function') {
      try {
        G.cameraRig.kick(0.035);
      } catch (_) {
        /* camera problem */
      }
    }
  }

  /** solves aimYaw / aimPitch (hull frame) for the current aim point → false without one */
  _solve() {
    const ws = this.ws;
    const f = this.f;
    const v = this.v;
    const crewed = !!v.driver || !!ws.instigator();
    this.aimOk = !!(ws.aimValid && crewed && !v.wrecked);
    if (!this.aimOk) return false;
    // ballistic launch direction from the barrel pivot
    f.point(this.BP.x, this.BP.y, this.BP.z, _o);
    ballisticDir(_o, ws.aimPoint, this.shellSpeed, 1, _d);
    const lx = _d.dot(f.ax);
    const ly = _d.dot(f.ay);
    const lz = _d.dot(f.az);
    this.aimYaw = Math.atan2(lx, lz);
    this.aimPitch = clamp(Math.atan2(ly, Math.hypot(lx, lz)), this.pitchMin, this.pitchMax);
    return true;
  }

  /** slews the turret / barrel toward the solved aim (rate limited) */
  _aim(dt) {
    if (!this._solve()) return;
    const dy = wrapPi(this.aimYaw - this.turretYaw);
    const step = this.slew * dt;
    this.turretYaw = wrapPi(this.turretYaw + clamp(dy, -step, step));
    const es = this.elev * dt;
    this.barrelPitch += clamp(this.aimPitch - this.barrelPitch, -es, es);
  }

  // ---- crush ---------------------------------------------------------------------------------

  _crushScan(f, dt) {
    const v = this.v;
    const def = v.def;
    const d = def.dims;
    const moving = Math.abs(this.u) > 0.35 || Math.abs(this.wy) > 0.12;
    const vehicles = G.vehicles;
    if (moving && vehicles && typeof vehicles.inRadius === 'function') {
      _near.length = 0;
      try {
        vehicles.inRadius(v.pos, d.length * 0.75 + 4, _near);
      } catch (_) {
        _near.length = 0;
      }
      const hax = d.width / 2 + 0.05;
      const haz = d.length / 2 + 0.35;
      for (let i = 0; i < _near.length; i++) {
        const o = _near[i];
        if (o === v || !o.body || !o.def || this.crushed.has(o)) continue;
        if (o.def.mass > this.mass * (this.apc ? 0.26 : 0.3)) continue;
        if (o.mode === 'frozen') continue;
        _v.copy(o.pos).sub(v.pos);
        if (Math.abs(_v.y) > 2.5) continue;
        const bx = _v.dot(f.ax);
        const bz = _v.dot(f.az);
        const oy = o.yaw - f.heading;
        if (rectsOverlap(hax, haz, bx, bz, Math.cos(oy), -Math.sin(oy), o.def.dims.width / 2, o.def.dims.length / 2)) this._crush(o, f);
      }
      _near.length = 0;
    }
    // crushed vehicles: keep while under / against the hull
    for (const [o, rec] of this.crushed) {
      if (!o.alive || !o.body) {
        this.crushed.delete(o);
        continue;
      }
      _v.copy(o.pos).sub(v.pos);
      const bx = _v.dot(f.ax);
      const bz = _v.dot(f.az);
      const oy = o.yaw - f.heading;
      const over = rectsOverlap(d.width / 2 + 0.2, d.length / 2 + 0.5, bx, bz, Math.cos(oy), -Math.sin(oy), o.def.dims.width / 2, o.def.dims.length / 2);
      rec.t += dt;
      if (over) {
        rec.away = 0;
        rec.base = o.pos.y;
        // pinned under the tracks
        impulse(o.body, 0, -o.def.mass * GRAV * 0.6 * dt, 0);
        const flat = clamp01(rec.t / 0.5);
        const s = 1 - 0.42 * flat;
        if (o.model && o.model.group && o.model.group.scale.y > s) o.model.group.scale.y = s;
      } else {
        rec.away += dt;
        if (rec.away > 0.6) {
          this._release(o, rec);
          this.crushed.delete(o);
        }
      }
    }
    // people / animals under the tracks
    if (moving && G.entities && G.entities.query) {
      _ents.length = 0;
      try {
        G.entities.query(v.pos, d.length / 2 + 2, living, _ents);
      } catch (_) {
        _ents.length = 0;
      }
      const now = G.time.game;
      for (let i = 0; i < _ents.length; i++) {
        const e = _ents[i];
        if (e.vehicle || (v.seatOf && v.seatOf(e) >= 0)) continue;
        _v.copy(e.pos).sub(v.pos);
        if (_v.y > 1.4 || _v.y < -1.5) continue;
        const bx = _v.dot(f.ax);
        const bz = _v.dot(f.az);
        if (Math.abs(bx) > d.width / 2 + 0.15 || Math.abs(bz) > d.length / 2 + 0.25) continue;
        const last = this.hits.get(e);
        if (last !== undefined && now - last < 1) continue;
        this.hits.set(e, now);
        _info.type = 'crush';
        _info.source = v;
        _info.instigator = v.driver || null;
        _info.point = e.pos;
        _info.dir = f.az;
        _info.impulse = 400;
        try {
          if (G.combat && G.combat.dealDamage) G.combat.dealDamage(e, 420, _info);
        } catch (err) {
          reportError(err, 'vehicleTank', 'crushLiving');
        }
        _eo.dir = null;
        _eo.count = 10;
        _eo.scale = 1;
        burst('blood', e.pos, _eo);
      }
      _ents.length = 0;
      if (this.hits.size > 32) this.hits.clear();
    }
  }

  _crush(o, f) {
    const v = this.v;
    const rec = { t: 0, away: 0, base: o.pos.y, h0: Math.min(o.def.dims.height * 0.62, 1.05), h1: Math.max(0.32, o.def.dims.height * 0.3), saved: [] };
    try {
      for (let i = 0; i < o.body.numColliders(); i++) {
        const c = o.body.collider(i);
        rec.saved.push(c.solverGroups ? c.solverGroups() : DEFAULT_SOLVER);
        c.setSolverGroups(CRUSHED_SOLVER);
      }
    } catch (err) {
      reportError(err, 'vehicleTank', 'crushGroups');
    }
    this.crushed.set(o, rec);
    flattened.add(o);
    this.crushCount++;
    this.lastCrushed = o;
    if (o.mode && o.mode !== 'physics' && typeof o.setMode === 'function') {
      try {
        o.setMode('physics');
      } catch (_) {
        /* vphys problem */
      }
    }
    _info.type = 'crush';
    _info.source = v;
    _info.instigator = v.driver || null;
    _info.point = o.pos;
    _info.dir = f.az;
    _info.impulse = 0;
    try {
      if (G.combat && G.combat.dealDamage) G.combat.dealDamage(o, Math.max(600, (o.maxHealth || 1000) * 0.7), _info);
      else if (o.takeDamage) o.takeDamage(800, _info);
    } catch (err) {
      reportError(err, 'vehicleTank', 'crushDamage');
    }
    try {
      if (typeof o.damageZone === 'function') o.damageZone('roof', 1);
      if (o.model && typeof o.model.setDamage === 'function') o.model.setDamage('roof', 1);
      if (o.model && typeof o.model.breakGlass === 'function') o.model.breakGlass('all', 2);
    } catch (_) {
      /* model problem */
    }
    // the people inside
    const seats = o.seats || [];
    for (let i = 0; i < seats.length; i++) {
      const occ = seats[i].occupant;
      if (!occ || occ === G.player) continue;
      try {
        if (G.combat && G.combat.dealDamage) G.combat.dealDamage(occ, 300, _info);
      } catch (_) {
        /* combat problem */
      }
    }
    if (G.player && G.player.vehicle === o && G.combat && G.combat.dealDamage) {
      try {
        G.combat.dealDamage(G.player, 45, _info);
      } catch (_) {
        /* combat problem */
      }
    }
    _p.copy(o.pos);
    _p.y += o.def.dims.height * 0.7;
    _eo.dir = null;
    _eo.count = 16;
    _eo.scale = 1.2;
    burst('glass', _p, _eo);
    _eo.count = 10;
    burst('debris', _p, _eo);
    _eo.count = 12;
    burst('spark', _p, _eo);
    play('crash_big', _p, 1, 0.75);
    play('glass_break', _p, 0.9, 0.9);
    stimulus('crash', _p, 60, 1, v.driver || v);
    if (G.player && G.player.vehicle === v) fxCall('shake', 0.3, _p);
    try {
      G.events.emit('vehicle:crush', { vehicle: v, target: o, instigator: v.driver || null });
    } catch (err) {
      reportError(err, 'vehicleTank', 'crushEvent');
    }
  }

  _release(o, rec) {
    try {
      for (let i = 0; i < o.body.numColliders(); i++) o.body.collider(i).setSolverGroups(rec.saved[i] !== undefined ? rec.saved[i] : DEFAULT_SOLVER);
    } catch (_) {
      /* body gone */
    }
  }

  _breakPath(f) {
    const v = this.v;
    const d = v.def.dims;
    const dir = this.u >= 0 ? 1 : -1;
    f.point(0, 0.6, dir * (d.length / 2 + 0.6), _p);
    _info.type = 'crush';
    _info.source = v;
    _info.instigator = v.driver || null;
    _info.point = _p;
    _info.dir = f.az;
    _info.impulse = this.mass * Math.abs(this.u) * 0.2;
    const r = d.width / 2 + 0.6;
    try {
      if (G.props && typeof G.props.breakAll === 'function') G.props.breakAll(_p, r, _info);
    } catch (err) {
      reportError(err, 'vehicleTank', 'props.breakAll');
    }
    try {
      const veg = G.vegetation;
      if (veg && typeof veg.breakAll === 'function') veg.breakAll(_p, r, _info);
      else if (veg && typeof veg.knockDown === 'function') veg.knockDown(_p, r, _info);
    } catch (err) {
      reportError(err, 'vehicleTank', 'vegetation.break');
    }
    // free prop entities in the path
    if (G.entities && G.entities.query) {
      _ents.length = 0;
      try {
        G.entities.query(_p, r + 0.8, 'prop', _ents);
      } catch (_) {
        _ents.length = 0;
      }
      for (let i = 0; i < _ents.length; i++) {
        const e = _ents[i];
        if (e.broken || e.alive === false) continue;
        try {
          if (G.destruction && typeof G.destruction.break === 'function') G.destruction.break(e, _info);
          else if (typeof e.takeDamage === 'function') e.takeDamage(5000, _info);
        } catch (_) {
          /* prop problem */
        }
      }
      _ents.length = 0;
    }
  }

  // ---- simulation -------------------------------------------------------------------------------

  fixedUpdate(dt) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const c = v.controls;
    const running = v.engineOn && !v.wrecked && v.engineHealth > 0 && !v.flooded;
    const thr = running ? clamp(c.throttle || 0, -1, 1) : 0;
    const brk = running ? clamp01(c.brake || 0) : 0;
    const steer = running ? clamp(c.steer || 0, -1, 1) : 0;
    const wantMove = Math.abs(thr) > 0.02 || brk > 0.02 || Math.abs(steer) > 0.02;
    const crewed = !!v.driver || !!this.ws.instigator();
    if (body.isSleeping()) {
      if (!wantMove && !(crewed && this.ws.aimValid)) {
        this.rpm = approach(this.rpm, running ? 0.18 : 0, dt);
        return;
      }
      body.wakeUp();
    }
    const f = this.f.read(body);
    const m = this.mass;
    // ---- water (apc swims) ------------------------------------------------------------------------
    let swim = false;
    if (this.hydro) {
      const wl = waterLevelAt(f.pos.x, f.pos.z);
      if (wl > -1e6 && wl - f.pos.y > 0.55) {
        this.hydro.step(body, f, dt);
        swim = this.hydro.wet > 0.3;
      }
    }
    this.swimming = swim;
    // ---- suspension -------------------------------------------------------------------------------
    const pts = this.pts;
    const ph = G.physics;
    _rayOpts.excludeBody = body;
    _d.copy(f.ay).negate();
    let Nt = 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    _n.set(0, 0, 0);
    let nc = 0;
    const ayY = Math.max(0.35, f.ay.y);
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      f.point(pt.x, pt.top, pt.z, _o);
      const maxLen = pt.free + this.travel + 0.4;
      let dist = maxLen + 1;
      let nx = 0;
      let ny = 1;
      let nz = 0;
      const hit = ph && ph.raycast ? ph.raycast(_o, _d, maxLen, _rayOpts) : null;
      if (hit) {
        dist = hit.distance;
        nx = hit.normal.x;
        ny = hit.normal.y;
        nz = hit.normal.z;
      }
      // crushed cars: the hull rides on their crumpling height
      if (this.crushed.size) {
        for (const [o, rec] of this.crushed) {
          _v.set(_o.x - o.pos.x, 0, _o.z - o.pos.z);
          const sy = Math.sin(o.yaw);
          const cyaw = Math.cos(o.yaw);
          const lx = _v.x * cyaw - _v.z * sy;
          const lz = _v.x * sy + _v.z * cyaw;
          if (Math.abs(lx) > o.def.dims.width / 2 || Math.abs(lz) > o.def.dims.length / 2) continue;
          const h = rec.h0 + (rec.h1 - rec.h0) * clamp01(rec.t / 0.45);
          const dd = (_o.y - (rec.base + h)) / ayY;
          if (dd < dist) {
            dist = dd;
            nx = 0;
            ny = 1;
            nz = 0;
          }
        }
      }
      const comp = pt.free - dist;
      pt.comp = comp;
      if (comp <= 0) {
        pt.contact = false;
        pt.N = 0;
        continue;
      }
      pt.contact = true;
      _p.copy(_o).addScaledVector(_d, dist);
      f.pointVel(_p, _pv);
      const vUp = _pv.dot(f.ay);
      let N = this.k * comp - this.c * vUp;
      if (comp > this.travel) N += this.k * 6 * (comp - this.travel);
      N = clamp(N, 0, (m * GRAV * 6) / pts.length);
      pt.N = N;
      impulseAt(body, f.ay.x * N * dt, f.ay.y * N * dt, f.ay.z * N * dt, _p);
      Nt += N;
      cx += _p.x * N;
      cy += _p.y * N;
      cz += _p.z * N;
      _n.x += nx * N;
      _n.y += ny * N;
      _n.z += nz * N;
      nc++;
    }
    _rayOpts.excludeBody = null;
    this.contacts = nc;
    this.grounded = Nt > m * GRAV * 0.12;
    this.airborne = !this.grounded && !swim;
    v.grounded = this.grounded;
    // ---- commands ---------------------------------------------------------------------------------
    const vmax = swim ? 3.2 : this.vmax;
    const vrev = swim ? 1.8 : this.vrev;
    let vT = 0;
    let braking = !running;
    if (thr > 0.02) vT = thr * vmax;
    else if (thr < -0.02) vT = thr * vrev;
    else if (brk > 0.02) {
      if (this.u > 1.2 && !this.reversing) {
        vT = 0;
        braking = true;
      } else vT = -brk * vrev;
    }
    this.reversing = vT < -0.1 || (this.u < -0.5 && vT <= 0);
    this.braking = braking;
    // ---- traction ---------------------------------------------------------------------------------
    let wyT = 0;
    const turn = this.turnRate * (1 - 0.45 * clamp01(Math.abs(this.u) / this.vmax));
    wyT = -steer * turn * (this.reversing && this.u < -0.5 ? -1 : 1);
    if (this.grounded) {
      const inv = 1 / Nt;
      _p.set(cx * inv, cy * inv, cz * inv);
      _n.normalize();
      _tf.copy(f.az).addScaledVector(_n, -f.az.dot(_n)).normalize();
      _tl.copy(f.ax).addScaledVector(_n, -f.ax.dot(_n)).normalize();
      f.pointVel(_p, _pv);
      const u = _pv.dot(_tf);
      const vl = _pv.dot(_tl);
      this.u = u;
      const Fmax = this.mu * Nt;
      let F = m * (vT - u) * (braking ? 4 : 2.2);
      if (!braking && Math.sign(F) === Math.sign(vT - 0) && Math.abs(vT) > 0.05) {
        const Fe = Math.min(m * this.accel * 1.6, this.power / Math.max(2, Math.abs(u)));
        F = clamp(F, -Fe, Fe);
      } else F = clamp(F, -m * 7, m * 7);
      F = clamp(F, -Fmax, Fmax);
      const Fl = clamp(-m * vl * 7, -this.muLat * Nt, this.muLat * Nt);
      // gravity along the slope is held by the tracks when parked (no creep)
      impulseAt(body, (_tf.x * F + _tl.x * Fl) * dt, (_tf.y * F + _tl.y * Fl) * dt, (_tf.z * F + _tl.z * Fl) * dt, _p);
      this.slipping = Math.abs(F) >= Fmax * 0.98 && Math.abs(vT - u) > 1.5;
      // yaw (skid steer: torque limited by the track grip)
      const Tmax = 0.75 * Nt * this.halfTrack * 1.4;
      const dwMax = (Tmax * dt) / this.I.y;
      const dw = clamp((wyT - f.wy) * 0.35, -dwMax, dwMax);
      rateImpulse(body, f, this.I, 0, dw, 0);
      this.wy = f.wy;
    } else if (swim) {
      // water-jets: thrust along the hull, steering by differential jets
      const u = f.u;
      this.u = u;
      const F = clamp(m * (vT - u) * 0.6, -m * 0.8, m * 0.8);
      impulse(body, f.az.x * F * dt, 0, f.az.z * F * dt);
      const Fl = -m * f.vl * 0.8;
      impulse(body, f.ax.x * Fl * dt, 0, f.ax.z * Fl * dt);
      rateImpulse(body, f, this.I, 0, clamp((wyT * 0.6 - f.wy) * 0.08, -0.02, 0.02), 0);
      this.wy = f.wy;
    } else {
      this.u = f.u;
      this.wy = f.wy;
    }
    // track surface speeds (visual slip, sound)
    const ts = this.slipping ? vT : this.u;
    this.trackSpeedL = ts - this.wy * this.halfTrack;
    this.trackSpeedR = ts + this.wy * this.halfTrack;
    this.trackL += this.trackSpeedL * dt;
    this.trackR += this.trackSpeedR * dt;
    // ---- crush / break -------------------------------------------------------------------------
    this.scanK = (this.scanK + 1) % 3;
    if (this.scanK === 0 || this.crushed.size) this._crushScan(f, dt * (this.scanK === 0 || !this.crushed.size ? 1 : 1));
    this.breakT -= dt;
    if (this.breakT <= 0 && Math.abs(this.u) > 1.2 && this.grounded) {
      this.breakT = 0.15;
      this._breakPath(f);
    }
    // ---- turret --------------------------------------------------------------------------------
    this._aim(dt);
    if (this.recoilT > 0) this.recoilT = Math.max(0, this.recoilT - dt * 2.2);
    // ---- telemetry -------------------------------------------------------------------------------
    const sp = Math.abs(this.u) / this.vmax;
    const target = running ? clamp01(0.2 + 0.55 * sp + 0.35 * Math.abs(thr || (brk > 0.02 ? brk : 0)) + (this.slipping ? 0.15 : 0)) : 0;
    this.rpm = approach(this.rpm, target, dt * 1.6);
    this.rpmAbs = this.rpm * 2600;
    this.load = running ? clamp01(Math.abs(thr) + brk * 0.5 + Math.abs(steer) * 0.4) : 0;
    this.gear = this.reversing ? -1 : sp < 0.02 && !wantMove ? 0 : 1 + Math.min(4, Math.floor(sp * 5));
    if (running && thr > 0.4 && this.prevThrottle <= 0.4 && camDist2(v.pos) < 120 * 120) this._exhaustPuff();
    this.prevThrottle = thr;
  }

  _exhaustPuff() {
    const v = this.v;
    const ex = v.model.exhausts;
    if (!ex || !ex.length) return;
    for (let i = 0; i < ex.length && i < 2; i++) {
      const e = ex[i];
      const x = Array.isArray(e) ? e[0] : e.x;
      const y = Array.isArray(e) ? e[1] : e.y;
      const z = Array.isArray(e) ? e[2] : e.z;
      this.f.point(x, y, z, _p);
      _eo.dir = this.f.ay;
      _eo.count = 6;
      _eo.scale = 1.6;
      _eo.velocity = null;
      burst('smoke_black', _p, _eo);
    }
  }

  postPhysics() {
    this.v.grounded = this.grounded;
  }

  update(dt) {
    const v = this.v;
    const model = v.model;
    const parts = model.parts || {};
    const near = camDist2(v.pos) < 160 * 160;
    // turret / barrel (the wreck pose owns them once burnt)
    if (!v.wrecked && !model.burnt) {
      if (parts.turret) parts.turret.rotation.y = this.turretYaw;
      if (parts.barrel) {
        parts.barrel.rotation.x = -this.barrelPitch;
        const r = this.recoilT;
        parts.barrel.position.z = this.barrelZ - (r > 0.6 ? (1 - r) * 1.1 : r * 0.68) * (this.apc ? 0.3 : 1);
      }
      // the gunner turns with the turret
      const gs = v.seats && v.seats[1];
      if (gs && gs.occupant && gs.occupant.character && gs.occupant.character.group) gs.occupant.character.group.rotation.y = this.turretYaw;
    }
    // tracks / wheels
    if (!this.apc) {
      if (model.setTracks && this.slipping) model.setTracks(this.trackL, this.trackR);
    } else this._wheels(dt);
    // hatches / ramp / trim vane
    if (model.setJoint && !model.burnt) {
      const drv = v.driver && !v.wrecked ? 1 : 0;
      const gun = v.seats && v.seats[1] && v.seats[1].occupant ? 1 : 0;
      this._joint('hatchD', drv, dt);
      this._joint(this.apc ? 'hatchT' : 'hatch', gun, dt);
      if (this.apc) {
        if (this.rampT > 0) this.rampT -= dt;
        this._joint('ramp', this.rampT > 0 && Math.abs(this.u) < 1 ? 1 : 0, dt);
        this._joint('trimVane', this.swimming ? 1 : 0, dt);
      }
    }
    // fx: dust behind the tracks, water wash, track clatter
    const sp = Math.abs(this.u);
    if (near && !v.wrecked && (this.grounded || this.swimming)) {
      const d = v.def.dims;
      const surf = G.world && G.world.surfaceAt ? G.world.surfaceAt(v.pos.x, v.pos.z) : 'road';
      const dusty = surf === 'dirt' || surf === 'sand' || surf === 'grass' || surf === 'mud' || surf === 'snow' || surf === 'rock';
      const wet = G.weather && G.weather.wetness > 0.4;
      const rate = this.swimming ? 0 : clamp01((sp - 1.5) / 8) * (dusty ? 26 : wet ? 0 : 7) + (this.slipping ? 10 : 0) + (Math.abs(this.wy) > 0.25 && sp < 2 ? 6 : 0);
      for (let s = 0; s < 2; s++) {
        const key = s ? 'dustR' : 'dustL';
        const snow = surf === 'snow';
        this.fx.idle(key + (snow ? 'd' : 's'));
        const h = this.fx.ensure(key + (snow ? 's' : 'd'), snow ? 'snow_puff' : 'dust', dusty ? 1.6 : 1.1, 140);
        if (h && 'scale' in h) h.scale = dusty ? 1.6 : 1.1;
        if (h) {
          this.f.point((s ? -1 : 1) * this.halfTrack, 0.25, -d.length * 0.45 * Math.sign(this.u || 1), h.pos);
          h.rate = rate;
          if (h.dir) h.dir.copy(this.f.az).multiplyScalar(-Math.sign(this.u || 1) * 0.6).add(this.f.ay);
        }
      }
      if (this.swimming) {
        const h = this.fx.ensure('wash', 'spray', 1.2, 140);
        if (h) {
          this.f.point(0, 0.9, -d.length * 0.5, h.pos);
          h.rate = clamp01(sp / 2.5) * 30 + 6;
        }
      } else this.fx.idle('wash');
    } else {
      this.fx.idle('dustLd');
      this.fx.idle('dustRd');
      this.fx.idle('dustLs');
      this.fx.idle('dustRs');
      this.fx.idle('wash');
    }
    // track clatter
    const clatter = near && !v.wrecked && this.grounded && (sp > 0.25 || Math.abs(this.wy) > 0.08);
    if (clatter) {
      if (!this.trackSnd && G.audio && G.audio.play) {
        try {
          this.trackSnd = G.audio.play('_tracks', { pos: v.pos, loop: true, volume: 0 });
        } catch (_) {
          this.trackSnd = null;
        }
      }
      const h = this.trackSnd;
      if (h) {
        const k = clamp01(Math.max(sp / 8, Math.abs(this.wy) * 2));
        if (h.setPos) h.setPos(v.pos);
        if (h.setVolume) h.setVolume((this.apc ? 0.35 : 0.9) * (0.25 + 0.75 * k));
        if (h.setPitch) h.setPitch(0.6 + 0.8 * clamp01(sp / this.vmax));
      }
    } else if (this.trackSnd) this.trackSnd = stopHandle(this.trackSnd);
    // hud
    const h = this.hud;
    const f = this.f;
    h.altitude = v.pos.y;
    h.agl = 0;
    h.airspeed = Math.abs(this.u);
    h.speed = this.u;
    h.vspeed = f.vel.y;
    h.heading = compass(v.yaw);
    h.throttle = clamp01(Math.abs(v.controls.throttle || 0));
    h.turret = Math.round((this.turretYaw * 180) / Math.PI);
    const w0 = this.ws.list[0];
    if (w0) {
      h.weapon = w0.id;
      h.reload = w0.progress;
      h.ammo = w0.ammo;
    }
  }

  _joint(name, target, dt) {
    const j = this.joints;
    const cur = j[name] || 0;
    if (cur === target) return;
    const nv = approach(cur, target, dt * 1.6);
    j[name] = nv;
    try {
      this.v.model.setJoint(name, nv);
    } catch (_) {
      /* model without that joint */
    }
  }

  _wheels(dt) {
    const v = this.v;
    const steerT = clamp(v.controls.steer || 0, -1, 1) * (Math.abs(this.u) > 0.5 ? 0.32 : 0.12);
    this.steerVis += (steerT - this.steerVis) * Math.min(1, dt * 5);
    for (let i = 0; i < this.pts.length; i++) {
      const pt = this.pts[i];
      const w = pt.wheel;
      if (!w) continue;
      const left = pt.x > 0;
      const s = left ? this.trackSpeedL : this.trackSpeedR;
      if (w.spin) w.spin.rotation.x += (s / (w.radius || 0.55)) * dt;
      if (w.pivot) {
        const off = pt.contact ? clamp(pt.comp - this.sag, -0.25, 0.25) : -0.22;
        pt.sy += (off - pt.sy) * Math.min(1, dt * 20);
        w.pivot.position.y = pt.restY + pt.sy;
        if (w.steer || w.front) w.pivot.rotation.y = this.steerVis * (w.steer < 0 ? -1 : 1) * (pt.z > 1.5 ? 1 : 0.55);
      }
    }
  }

  onMode(mode) {
    if (mode !== 'physics') {
      this.fx.stopAll();
      this.trackSnd = stopHandle(this.trackSnd);
      this._releaseAll();
    }
  }

  onEnter(entity, seat) {
    if (this.apc && seat >= 2) this.rampT = 2.2;
  }

  onExit(entity, seat) {
    if (this.apc && seat >= 2) this.rampT = 2.2;
    if (seat === 0 && !this.apc) this.joints.hatch = Math.max(this.joints.hatch, 0); // commander hatch anim on exit
    if (seat === 0 || seat === 1) {
      // hatch exit: the hatch flips open while the crewman climbs out
      this.joints[seat === 0 ? 'hatchD' : this.apc ? 'hatchT' : 'hatch'] = 1;
      try {
        this.v.model.setJoint(seat === 0 ? 'hatchD' : this.apc ? 'hatchT' : 'hatch', 1);
      } catch (_) {
        /* no joint */
      }
    }
  }

  onWreck() {
    this.ws.stopAll();
    this._releaseAll();
    this.trackSnd = stopHandle(this.trackSnd);
  }

  _releaseAll() {
    for (const [o, rec] of this.crushed) this._release(o, rec);
    this.crushed.clear();
  }

  dispose() {
    this.fx.stopAll();
    this.trackSnd = stopHandle(this.trackSnd);
    this._releaseAll();
    this.ws.dispose();
    live.delete(this);
  }
}

export const vehicleTank = registerSystem({
  name: 'vehicleTank',
  order: 62.6,
  TankController,
  HoverController,
  UfoController,
  /** legacy factory form */
  create(vehicle, opts) {
    const c = new TankController(vehicle);
    c.init(vehicle, opts);
    return c;
  },
  init() {
    // the apc carries 6: two more troop seats on the def (so models, seat counts and AI agree)
    try {
      const defs = G.vehicles && G.vehicles.defs;
      const apc = defs && (defs.apc || (typeof defs.get === 'function' ? defs.get('apc') : null));
      if (apc && Array.isArray(apc.seats) && apc.seats.length < 6 && !Object.isFrozen(apc.seats)) {
        apc.seats.push({ x: -0.5, y: 0.75, z: -2.35, role: 'passenger', h: 1.2 }, { x: 0.5, y: 0.75, z: -2.35, role: 'passenger', h: 1.2 });
      }
    } catch (err) {
      reportError(err, 'vehicleTank', 'apcSeats');
    }
    const reg = G.vehicles && (G.vehicles.registerClass || null);
    if (reg) {
      G.vehicles.registerClass('tank', TankController);
      G.vehicles.registerClass('hover_car', HoverController);
      G.vehicles.registerClass('ufo', UfoController);
    } else if (G.vehicles && G.vehicles.registerController) G.vehicles.registerController('tank', { create: (v, o) => vehicleTank.create(v, o) });
  },
  update(dt) {
    if (UfoController.secretTick) UfoController.secretTick(dt);
    tickFlattened(dt);
  },
  lateUpdate(dt) {
    if (UfoController.lateTick) UfoController.lateTick(dt);
  },
});

export default vehicleTank;
