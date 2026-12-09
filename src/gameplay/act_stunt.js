// MUGEN CITY — activities: stunts (module `missions`, stage 2).
//
// 1. Stunt jumps at every `stunt_jump` POI: driving off the ramp lip fast launches a scored jump
//    with slow motion, a letterbox and a side camera; scored on distance, height, rotation and
//    landing quality (パーフェクト / ナイス / ラフ / クラッシュ) → medals, first-clear money, records.
//    The side camera is picked among candidates with line-of-sight probes (G.cameraRig.shotClear:
//    physics + tree crowns, ≥ 1.5 m from blockers), keeps re-checking its sight line while it
//    travels with the car and falls back to the chase cam; the HUD, the touch controls
//    (G.touch.setVisible) and the toast feed (G.ui.holdFeed) step aside for the whole cinematic.
// 2. Free-form stunt combos anywhere while driving (outside missions / activities): air time,
//    flips, barrel rolls, spins, near misses, drifts and wheelies add points and a multiplier on
//    the combo meter; the combo banks into money after a calm moment, a crash loses it.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, d2, yen, round100, sfx, pay, reward, medalOf, MEDAL, MEDAL_COL, CORAL, CYAN, GOLD, stimulus, playerVehicle, toast } from './act_util.js';
import { comboHud, resultCard, letterbox, splash } from './act_hud.js';
import { botMove } from './mis_util.js';

const JUMP_MEDALS = [52, 36, 22]; // metres: gold, silver, bronze
const jumps = []; // {id, poi, name, x, y, z, yaw, lipX, lipY, lipZ, fx, fz}
const done = {}; // jump id → {best, medal, score}
const _q = new THREE.Quaternion();
const _w = new THREE.Vector3();
const _up = new THREE.Vector3();

let jump = null; // active stunt jump tracking
let botJ = null; // jump armed by botJump() (slow motion in tests)
let nearJ = null;
let scanT = 0;

// free-form combo state
const C = {
  on: false, pts: 0, mult: 0, lines: [], win: 0, airT: 0, maxAgl: 0, rotP: 0, rotR: 0, rotY: 0, flips: 0, rolls: 0, spins: 0,
  driftT: 0, wheelieT: 0, nearT: 0, lastCrash: 0, banked: 0, best: 0, tricks: 0, airborne: false, groundT: 0, landed: false,
};
const near = new Map(); // vehicle → {min, t}

function stuntBonus() {
  const S = G.stats;
  const b = S && S.perk ? safe(() => S.perk('stuntBonus'), 'perk') : 1;
  return Number.isFinite(b) && b > 0 ? b : 1;
}

function addTrick(label, value, pts) {
  if (!C.on) {
    C.on = true;
    C.pts = 0;
    C.mult = 0;
    C.lines.length = 0;
  }
  C.pts += Math.round(pts);
  C.mult = Math.min(12, C.mult + 1);
  C.tricks++;
  C.lines.unshift([label, value]);
  if (C.lines.length > 3) C.lines.length = 3;
  C.win = 1;
  sfx('ui_tap', { volume: 0.55, pitch: 1.2 + Math.min(0.8, C.mult * 0.08) });
}

function bankCombo() {
  if (!C.on) return;
  C.on = false;
  const money = Math.min(60000, round100(C.pts * C.mult * 0.5 * stuntBonus()));
  if (money > 0) {
    pay(money, 'stunt');
    comboHud.bank(money);
    sfx('money', { volume: 0.6 });
    C.banked += money;
    C.best = Math.max(C.best, C.pts * C.mult);
    const P = G.player;
    if (P && C.mult >= 3) stimulus('stunt', P.pos, 45, Math.min(1, C.mult / 8), P);
  } else comboHud.hide();
  G.events.emit('activity:combo', { points: C.pts, mult: C.mult, money });
}

function failCombo() {
  if (!C.on) return;
  C.on = false;
  comboHud.fail();
  sfx('ui_error', { volume: 0.5 });
  G.events.emit('activity:combo', { points: C.pts, mult: C.mult, money: 0, failed: true });
}

function busy() {
  const M = G.missions;
  const A = G.activities;
  return !!((M && (M.active || M.work)) || (A && A.active));
}

// ---- free-form tracking (called every frame with game dt) -------------------------------------------
function trackFree(v, dt) {
  const cls = v.def ? v.def.class : '';
  if (cls !== 'car' && cls !== 'bike' && cls !== 'bicycle' && cls !== 'truck') return;
  const air = v.grounded === false;
  const body = v.body;
  // air + rotation
  if (air) {
    C.airT += dt;
    if (Number.isFinite(v.telemetry && v.telemetry.agl)) C.maxAgl = Math.max(C.maxAgl, v.telemetry.agl);
    if (body && body.angvel && body.rotation) {
      const av = body.angvel();
      const r = body.rotation();
      _q.set(r.x, r.y, r.z, r.w).invert();
      _w.set(av.x, av.y, av.z).applyQuaternion(_q);
      C.rotP += _w.x * dt;
      C.rotR += _w.z * dt;
      C.rotY += _w.y * dt;
    }
    if (C.airT > 0.6) C.win = 1; // the combo holds while flying
    C.airborne = true;
    C.groundT = 0;
  } else {
    C.groundT += dt;
    if (C.airborne && C.groundT > 0.12) {
      C.airborne = false;
      const t = C.airT;
      if (t > 0.7 && C.maxAgl > 0.9) {
        const flips = Math.floor(Math.abs(C.rotP) / 5.3);
        const rolls = Math.floor(Math.abs(C.rotR) / 5.3);
        const spins = Math.floor(Math.abs(C.rotY) / 5.6);
        _up.set(0, 1, 0);
        if (body && body.rotation) {
          const r = body.rotation();
          _q.set(r.x, r.y, r.z, r.w);
          _up.applyQuaternion(_q);
        }
        const upright = _up.y > 0.6 && !v.upsideDown;
        if (!upright) failCombo();
        else {
          addTrick('エア', t.toFixed(1) + '秒', t * 130);
          if (flips) addTrick(flips > 1 ? flips + '回転フリップ' : 'フリップ', '+' + flips * 600, flips * 600);
          if (rolls) addTrick(rolls > 1 ? rolls + '回転バレルロール' : 'バレルロール', '+' + rolls * 550, rolls * 550);
          if (spins) addTrick('スピン ' + spins * 360, '+' + spins * 320, spins * 320);
          if (_up.y > 0.94 && t > 1.2) addTrick('クリーン着地', '×', 120);
        }
      }
      C.airT = 0;
      C.maxAgl = 0;
      C.rotP = C.rotR = C.rotY = 0;
    }
  }
  // drift
  const ctl = v.controller;
  const kmh = Math.abs(v.speed || 0) * 3.6;
  const slip = ctl && Number.isFinite(ctl.slip) ? Math.abs(ctl.slip) : Math.abs(v.slipAngle || 0);
  if (!air && kmh > 38 && (slip > 0.32 || (ctl && ctl.drifting)) && cls === 'car') {
    C.driftT += dt;
    C.win = Math.max(C.win, 0.6);
  } else if (C.driftT > 0) {
    if (C.driftT > 1.1) addTrick('ドリフト', C.driftT.toFixed(1) + '秒', C.driftT * 150);
    C.driftT = 0;
  }
  // wheelie
  const vis = v.visual;
  if ((cls === 'bike' || cls === 'bicycle') && !air && vis && vis.pitch > 0.2 && kmh > 10) {
    C.wheelieT += dt;
    C.win = Math.max(C.win, 0.6);
  } else if (C.wheelieT > 0) {
    if (C.wheelieT > 1.4) addTrick('ウィリー', C.wheelieT.toFixed(1) + '秒', C.wheelieT * 130);
    C.wheelieT = 0;
  }
  // near misses
  C.nearT -= dt;
  if (C.nearT <= 0 && kmh > 50) {
    C.nearT = 0.1;
    const list = G.vehicles && G.vehicles.list;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o === v || !o.pos || o.wrecked) continue;
        const dx = o.pos.x - v.pos.x;
        const dz = o.pos.z - v.pos.z;
        const dd = dx * dx + dz * dz;
        if (dd > 100) {
          const rec = near.get(o);
          if (rec) {
            near.delete(o);
            if (rec.min < 3.3 && !rec.hit && G.time.now - C.lastCrash > 0.6) addTrick('ニアミス', '+' + Math.round(150 + rec.rel * 6), 150 + rec.rel * 6);
          }
          continue;
        }
        if (Math.abs(o.pos.y - v.pos.y) > 3) continue;
        let rec = near.get(o);
        if (!rec) {
          rec = { min: 99, rel: 0, hit: false };
          near.set(o, rec);
        }
        const d = Math.sqrt(dd);
        if (d < rec.min) rec.min = d;
        const vx = (v.velocity ? v.velocity.x : 0) - (o.velocity ? o.velocity.x : 0);
        const vz = (v.velocity ? v.velocity.z : 0) - (o.velocity ? o.velocity.z : 0);
        rec.rel = Math.max(rec.rel, Math.hypot(vx, vz));
        if (rec.rel < 12) rec.min = 99;
      }
    }
  }
  if (near.size > 12) near.clear();
}

// ---- stunt jumps ------------------------------------------------------------------------------------------------
function loadJumps() {
  jumps.length = 0;
  const W = G.world;
  if (!W || !W.pois) return;
  for (const p of W.pois) {
    if (p.type !== 'stunt_jump') continue;
    const dta = p.data || {};
    const len = dta.length || 9;
    const hgt = dta.height || 2.6;
    const fx = Math.sin(p.yaw || 0);
    const fz = Math.cos(p.yaw || 0);
    let lip = null;
    const L = G.landmarks;
    const sp = L && L.spots ? safe(() => L.spots(p), 'spots') : null;
    if (sp && sp.lip) lip = Array.isArray(sp.lip) ? sp.lip[0] : sp.lip;
    const z0 = -4.5;
    const lx = lip ? lip.x : p.x + fx * (z0 + len);
    const lz = lip ? lip.z : p.z + fz * (z0 + len);
    const y0 = W.heightAt ? W.heightAt(p.x + fx * z0, p.z + fz * z0) : p.y;
    const ly = lip ? lip.y : y0 + hgt;
    jumps.push({ id: 'j' + p.id, poi: p.id, name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, fx, fz, lipX: lx, lipY: ly, lipZ: lz, speed: dta.speed || 22 });
  }
}

function launch(J, v) {
  const sys = G.activities;
  jump = { J, v, t: 0, camInit: false, air: false, maxH: 0, rot: 0, rotP: 0, rotR: 0, rotY: 0, release: null, cam: false, landT: 0, endT: 0, prevMode: null, sx: v.pos.x, sz: v.pos.z, landX: 0, landZ: 0, done: false };
  // slow motion + side camera (in test mode only for debug botJump() runs, so other modules'
  // scripted drives over a ramp keep real time)
  const slow = !(G.flags && G.flags.test) || botJ === J;
  botJ = null;
  if (slow && G.time && G.time.pushScale) {
    const rel = safe(() => G.time.pushScale(0.32), 'slowmo');
    jump.release = typeof rel === 'function' ? rel : null;
  }
  if (slow) letterbox(true);
  if (slow && G.ui && G.ui.hud && G.ui.hud.setVisible) {
    safe(() => G.ui.hud.setVisible(false), 'hud');
    jump.hud = true;
  }
  // touch buttons and the toast feed leave the letterboxed shot (restored by endJumpFx)
  const T = G.touch;
  if (slow && T && typeof T.setVisible === 'function') {
    jump.touchWas = T.visible !== false;
    safe(() => T.setVisible(false), 'touch');
    jump.touch = true;
  }
  if (slow && G.ui && typeof G.ui.holdFeed === 'function') {
    safe(() => G.ui.holdFeed('stunt_jump', true), 'feed');
    jump.feed = true;
  }
  const R = G.cameraRig;
  if (slow && R && R.setMode && R.free && pickSide(jump)) {
    jump.prevMode = R.mode;
    safe(() => R.setMode('free', { blend: 0 }), 'cam');
    jump.cam = true;
    camPose(jump);
  }
  sfx('whoosh', { volume: 0.8 });
  if (sys) G.events.emit('activity:jump', { id: J.id, phase: 'launch' });
}

const _cp = new THREE.Vector3();
const _ct = new THREE.Vector3();
const _cs = new THREE.Vector3();
const _cm = new THREE.Vector3();
// side-camera candidates: [side (+1 = right of the run-up), lateral m, along m (from the lip), height m]
const SIDE_CANDS = [
  [1, 16, 12, 4],
  [-1, 16, 12, 4],
  [1, 20, 6, 6],
  [-1, 20, 6, 6],
  [1, 13, 18, 5],
  [-1, 13, 18, 5],
  [1, 24, 14, 9],
  [-1, 24, 14, 9],
  [1, 18, -2, 7],
  [-1, 18, -2, 7],
  // crane shots over the tree line, then steep overhead shots (forest ramps)
  [1, 20, 12, 13],
  [-1, 20, 12, 13],
  [1, 28, 14, 18],
  [-1, 28, 14, 18],
  [1, 10, 12, 24],
  [-1, 10, 12, 24],
  [1, 6, 4, 22],
  [-1, 6, 4, 22],
  [1, 14, 16, 32],
  [-1, 14, 16, 32],
  // behind and above the run-up, looking along the flight (ramps hemmed in by trees)
  [1, 3, -11, 8],
  [-1, 3, -11, 8],
  [1, 4, -15, 13],
  [-1, 4, -15, 13],
];

// sample points of a typical flight: [m past the lip, m above the lip]
const FLIGHT = [
  [0, 0.8],
  [3, 1.6],
  [6, 2.2],
  [9, 2.6],
  [13, 3.0],
  [18, 3.2],
  [23, 2.6],
  [28, 1.4],
];

function shotClear(from, to, v, margin) {
  const R = G.cameraRig;
  if (!R || typeof R.shotClear !== 'function') return true;
  return R.shotClear(from, to, { margin: margin === undefined ? 1.5 : margin, excludeBody: v && v.body ? v.body : null, skipEnd: 2.2 });
}

/** chooses the side camera: sees the lip and the mid-flight point, clear of trees and walls */
function pickSide(jp) {
  const J = jp.J;
  const W = G.world;
  const lx = J.fz;
  const lz = -J.fx;
  // score: the lens clear of everything (≥ 1.5 m) and seeing the lip, then the number of
  // visible flight samples (the early ones count double: that is when the car is closest
  // to the trees the ramp stands among); the first candidate seeing the whole flight wins
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < SIDE_CANDS.length; i++) {
    const c = SIDE_CANDS[i];
    const x = J.lipX + J.fx * c[2] + lx * c[0] * c[1];
    const z = J.lipZ + J.fz * c[2] + lz * c[0] * c[1];
    const gy = W && W.heightAt ? W.heightAt(x, z) : J.lipY;
    _cs.set(x, Math.max(J.lipY + c[3], (Number.isFinite(gy) ? gy : J.lipY) + 2.5), z);
    let score = 0;
    let all = true;
    for (let k = 0; k < FLIGHT.length; k++) {
      const f = FLIGHT[k];
      _cm.set(J.lipX + J.fx * f[0], J.lipY + f[1], J.lipZ + J.fz * f[0]);
      const ok = shotClear(_cs, _cm, jp.v, k === 0 ? 1.5 : 0);
      if (k === 0 && !ok) {
        score = -1;
        break;
      }
      if (ok) score += k < 4 ? 2 : 1;
      else all = false;
    }
    if (stunts.debugCams) stunts.debugCams.push(i + ':' + score);
    if (score > bestScore) {
      best = i;
      bestScore = score;
      jp.camStart = jp.camStart || { x: 0, y: 0, z: 0 };
      jp.camStart.x = _cs.x;
      jp.camStart.y = _cs.y;
      jp.camStart.z = _cs.z;
      if (all) break;
    }
  }
  // at least the launch and part of the climb in view, else the chase cam stays
  jp.cand = bestScore >= 6 ? best : -1;
  if (jp.cand < 0) return false;
  const c = SIDE_CANDS[best];
  jp.side = c[0];
  jp.lat = c[1];
  jp.along = c[2];
  jp.hgt = c[3];
  // side cams let the car fly past them; close (behind / overhead) cams keep their offset
  jp.follow = c[1] >= 10 ? 'side' : 'offset';
  jp.ox = jp.camStart.x - J.lipX;
  jp.oy = jp.camStart.y - J.lipY;
  jp.oz = jp.camStart.z - J.lipZ;
  return true;
}

/** a clear angle around the car's current position (car-relative candidates) → jp.goal */
function reacquire(jp) {
  const J = jp.J;
  const v = jp.v;
  const W = G.world;
  const vx = v.velocity ? v.velocity.x : J.fx;
  const vz = v.velocity ? v.velocity.z : J.fz;
  const hl = Math.hypot(vx, vz) || 1;
  const fx = vx / hl;
  const fz = vz / hl;
  _ct.set(v.pos.x, v.pos.y + 0.8, v.pos.z);
  _cm.set(v.pos.x + fx * 6, v.pos.y + 1, v.pos.z + fz * 6);
  for (let i = 0; i < SIDE_CANDS.length; i++) {
    const c = SIDE_CANDS[i];
    const along = c[2] * 0.5;
    _cs.set(v.pos.x + fx * along + fz * c[0] * c[1], v.pos.y + c[3], v.pos.z + fz * along - fx * c[0] * c[1]);
    const gy = W && W.heightAt ? W.heightAt(_cs.x, _cs.z) : -Infinity;
    if (Number.isFinite(gy) && _cs.y < gy + 2.5) _cs.y = gy + 2.5;
    if (shotClear(_cs, _ct, v) && shotClear(_cs, _cm, v, 0)) {
      jp.goal.x = _cs.x;
      jp.goal.y = _cs.y;
      jp.goal.z = _cs.z;
      jp.follow = 'offset';
      jp.ox = _cs.x - v.pos.x;
      jp.oy = _cs.y - Math.max(v.pos.y, J.lipY);
      jp.oz = _cs.z - v.pos.z;
      return true;
    }
  }
  return false;
}

/** back to the chase camera (sight line lost) — the rest of the cinematic stays */
function dropCam(jp) {
  const R = G.cameraRig;
  if (!jp.cam || !R || !R.setMode) return;
  safe(() => R.setMode(jp.prevMode && jp.prevMode !== 'free' ? jp.prevMode : 'vehicle', { blend: 0.35 }), 'camDrop');
  jp.cam = false;
  jp.dropped = true;
}

function camPose(jp, dt) {
  const R = G.cameraRig;
  if (!R || !R.free || !jp.cam) return;
  const J = jp.J;
  const v = jp.v;
  const lx = J.fz * jp.side;
  const lz = -J.fx * jp.side;
  const f = R.free;
  const W = G.world;
  const rdt = dt || 0.016;
  _ct.set(v.pos.x, v.pos.y + 0.8, v.pos.z);
  if (!jp.camInit) {
    f.pos.set(jp.camStart.x, jp.camStart.y, jp.camStart.z);
    jp.camInit = true;
    jp.goal = { x: f.pos.x, y: f.pos.y, z: f.pos.z };
    jp.chk = 0;
    jp.lost = 0;
  } else {
    // travel with the car on the chosen side; only towards points that keep the sight line
    jp.chk -= rdt;
    if (jp.chk <= 0) {
      jp.chk = 0.15;
      // car-relative side point; when it is blocked, the same point craned up 5 / 10 m
      let found = false;
      for (let up = 0; up <= 10 && !found; up += 5) {
        if (jp.follow === 'offset') _cp.set(v.pos.x + jp.ox, Math.max(v.pos.y, J.lipY) + jp.oy + up, v.pos.z + jp.oz);
        else _cp.set(v.pos.x + lx * jp.lat - J.fx * 5, Math.max(v.pos.y + 3.5, J.lipY + jp.hgt * 0.6) + up, v.pos.z + lz * jp.lat - J.fz * 5);
        const gy = W && W.heightAt ? W.heightAt(_cp.x, _cp.z) : -Infinity;
        if (Number.isFinite(gy) && _cp.y < gy + 2.5) _cp.y = gy + 2.5;
        found = shotClear(_cp, _ct, v);
      }
      if (found) {
        jp.goal.x = _cp.x;
        jp.goal.y = _cp.y;
        jp.goal.z = _cp.z;
      }
      // the lens itself must keep seeing the car (a lighter margin: it is already placed);
      // lost → a hard cut to a clear angle around the car (at most twice), else the chase cam
      if (shotClear(f.pos, _ct, v, 0.6)) jp.lost = 0;
      else jp.lost += 0.15;
      if (jp.lost > 0.45) {
        if ((jp.cuts || 0) < 2 && reacquire(jp)) {
          jp.cuts = (jp.cuts || 0) + 1;
          jp.lost = 0;
          f.pos.set(jp.goal.x, jp.goal.y, jp.goal.z);
        } else {
          dropCam(jp);
          return;
        }
      }
    }
    const k = 1 - Math.exp(-rdt * 2.2);
    f.pos.x += (jp.goal.x - f.pos.x) * k;
    f.pos.y += (jp.goal.y - f.pos.y) * k;
    f.pos.z += (jp.goal.z - f.pos.z) * k;
  }
  const gy = W && W.heightAt ? W.heightAt(f.pos.x, f.pos.z) : 0;
  if (f.pos.y < gy + 2) f.pos.y = gy + 2;
  const dx = v.pos.x - f.pos.x;
  const dy = v.pos.y + 0.8 - f.pos.y;
  const dz = v.pos.z - f.pos.z;
  f.yaw = Math.atan2(dx, dz);
  f.pitch = -Math.atan2(dy, Math.hypot(dx, dz));
  // after the landing the result card docks at the top: frame the car lower (ease ~0.4 s)
  if (jp.done) {
    jp.lowK = Math.min(1, (jp.lowK || 0) + rdt * 2.5);
    f.pitch -= 0.17 * jp.lowK * jp.lowK * (3 - 2 * jp.lowK);
  }
  f.roll = 0;
  f.fov = 62;
}

function endJumpFx(jp) {
  if (jp.release) {
    safe(jp.release, 'release');
    jp.release = null;
  }
  letterbox(false);
  if (jp.hud && G.ui && G.ui.hud && G.ui.hud.setVisible) {
    safe(() => G.ui.hud.setVisible(true), 'hud');
    jp.hud = false;
  }
  if (jp.touch) {
    const T = G.touch;
    if (T && typeof T.setVisible === 'function' && jp.touchWas !== false) safe(() => T.setVisible(true), 'touch');
    jp.touch = false;
  }
  if (jp.feed) {
    if (G.ui && typeof G.ui.holdFeed === 'function') safe(() => G.ui.holdFeed('stunt_jump', false), 'feed');
    jp.feed = false;
  }
  const R = G.cameraRig;
  if (jp.cam && R && R.setMode) {
    safe(() => R.setMode(jp.prevMode && jp.prevMode !== 'free' ? jp.prevMode : 'vehicle', { blend: 0.4 }), 'camBack');
    jp.cam = false;
  }
}

function trackJump(dt) {
  const jp = jump;
  const v = jp.v;
  const P = G.player;
  jp.t += dt;
  if (!v || v.wrecked || !P || P.vehicle !== v) {
    if (jp.air && !jp.done) G.events.emit('activity:jump', { id: jp.J.id, phase: 'fail', reason: v && v.wrecked ? 'wrecked' : 'bailed' });
    endJumpFx(jp);
    jump = null;
    return;
  }
  const air = v.grounded === false;
  const J = jp.J;
  if (!jp.air) {
    if (air) jp.air = true;
    else if (jp.t > 0.7) {
      // never left the ground: no jump
      endJumpFx(jp);
      jump = null;
      return;
    }
  }
  if (jp.air && !jp.done) {
    jp.maxH = Math.max(jp.maxH, v.pos.y - J.lipY);
    const body = v.body;
    if (body && body.angvel && body.rotation) {
      const av = body.angvel();
      const r = body.rotation();
      _q.set(r.x, r.y, r.z, r.w).invert();
      _w.set(av.x, av.y, av.z).applyQuaternion(_q);
      jp.rotP += _w.x * dt;
      jp.rotR += _w.z * dt;
      jp.rotY += _w.y * dt;
    }
    // release the slow motion on the way down
    if (jp.release && (jp.t > 1.5 || (v.velocity && v.velocity.y < -6))) {
      safe(jp.release, 'release');
      jp.release = null;
    }
    if (!air) {
      jp.landT += dt;
      if (jp.landT > 0.1) {
        jp.done = true;
        jp.landX = v.pos.x;
        jp.landZ = v.pos.z;
        scoreJump(jp);
      }
    } else jp.landT = 0;
  }
  camPose(jp, (G.time && G.time.realDt) || dt);
  if (jp.done) {
    jp.endT += dt;
    if (jp.endT > 0.9) {
      endJumpFx(jp);
      jump = null;
    }
  } else if (jp.t > 9) {
    endJumpFx(jp);
    jump = null;
  }
}

function scoreJump(jp) {
  const J = jp.J;
  const v = jp.v;
  const dist = Math.hypot(jp.landX - J.lipX, jp.landZ - J.lipZ);
  const rot = Math.abs(jp.rotP) + Math.abs(jp.rotR) + Math.abs(jp.rotY);
  _up.set(0, 1, 0);
  if (v.body && v.body.rotation) {
    const r = v.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _up.applyQuaternion(_q);
  }
  const speedKept = Math.abs(v.speed || 0);
  let landing = 'ラフ';
  let lm = 1;
  if (_up.y < 0.55 || v.upsideDown || v.wrecked) {
    landing = 'クラッシュ';
    lm = 0.4;
  } else if (_up.y > 0.95 && speedKept > 10) {
    landing = 'パーフェクト';
    lm = 1.5;
  } else if (_up.y > 0.85) {
    landing = 'ナイス';
    lm = 1.2;
  }
  const flips = Math.floor(rot / 5.3);
  const score = Math.round((dist * 10 + Math.max(0, jp.maxH) * 25 + flips * 300) * lm);
  const medal = landing === 'クラッシュ' ? 0 : medalOf(dist, JUMP_MEDALS, false);
  const prev = done[J.id];
  const prevMedal = prev ? prev.medal : 0;
  const first = !prev;
  const rec = done[J.id] || (done[J.id] = { best: 0, medal: 0, score: 0, n: 0 });
  rec.n++;
  const improved = dist > rec.best && medal > 0;
  if (improved) rec.best = Math.round(dist * 10) / 10;
  if (medal > rec.medal) rec.medal = medal;
  rec.score = Math.max(rec.score, score);
  let money = 0;
  if (medal > prevMedal) money = round100(reward(1.2, 0.3) * [0, 0.25, 0.5, 1][medal] - (prevMedal ? reward(1.2, 0.3) * [0, 0.25, 0.5, 1][prevMedal] : 0));
  money += round100(score * 0.4 * stuntBonus());
  pay(money, 'stunt_jump');
  resultCard({ kicker: 'STUNT JUMP', title: landing, medal, stats: [['距離', dist.toFixed(1) + 'm'], ['高さ', Math.max(0, jp.maxH).toFixed(1) + 'm'], ['回転', Math.round((rot * 180) / Math.PI) + '°']], footLeft: score + ' pts', money });
  sfx(medal ? 'mission_pass' : landing === 'クラッシュ' ? 'crash_big' : 'bell', { volume: 0.7 });
  const P = G.player;
  if (P) stimulus('stunt', P.pos, 60, 1, P);
  if (medal && G.news && G.news.auto && (first || improved)) safe(() => G.news.auto('stunt_jump', { area: J.name, dist: Math.round(dist) }), 'news');
  G.events.emit('activity:jump', { id: J.id, phase: 'land', dist, height: jp.maxH, rot, landing, medal, score, money });
  if (G.activities && G.activities.setRecord) safe(() => G.events.emit('activity:record', { id: J.id, value: dist, medal: rec.medal, improved }), 'rec');
  stunts.last = { id: J.id, dist, height: jp.maxH, rot, landing, medal, score, money };
}

function checkLaunch(v) {
  const J = nearJ;
  if (!J) return;
  const dx = v.pos.x - J.lipX;
  const dz = v.pos.z - J.lipZ;
  const lz = dx * J.fx + dz * J.fz;
  const lx = dx * J.fz - dz * J.fx;
  if (Math.abs(lx) > 3.4 || lz < -2.2 || lz > 2.5) return;
  if (Math.abs(v.pos.y - J.lipY) > 2.5) return;
  const vel = v.velocity;
  if (!vel) return;
  const fwd = vel.x * J.fx + vel.z * J.fz;
  if (fwd < 12) return;
  launch(J, v);
}

// ---- part API -------------------------------------------------------------------------------------------------------
export const stunts = {
  name: 'stunts',
  jumps,
  done,
  combo: C,
  last: null,
  /** stunts.enabled = false turns the free-form combo meter off */
  enabled: true,

  start() {
    loadJumps();
    if (G.news && G.news.addKind) G.news.addKind('stunt_jump', 'entertainment', ['{area}で車が {dist}m の大ジャンプ。目撃者「鳥かと思った」', '{area}のジャンプ台に新記録 {dist}m、運営は「誰が作ったか不明」', 'スタントマン求む? {area}で {dist}m 跳んだ謎のドライバー']);
    G.events.on('vehicle:collision', (e) => {
      const P = G.player;
      if (!e || !P || e.vehicle !== P.vehicle) return;
      if ((e.impulse || 0) > 9000 || (e.other && e.other.type === 'vehicle' && (e.impulse || 0) > 4000)) {
        C.lastCrash = G.time.now;
        if (e.other) {
          const r = near.get(e.other);
          if (r) r.hit = true;
        }
        if (C.on && !C.airborne) failCombo();
      }
    });
    G.events.on('vehicle:destroyed', (e) => {
      const P = G.player;
      if (e && P && e.vehicle === P.vehicle) failCombo();
    });
  },

  tick(sys, dt, rdt) {
    const P = G.player;
    const v = playerVehicle();
    if (jump) {
      trackJump(dt);
    } else if (v && !busy()) {
      scanT -= rdt;
      if (scanT <= 0) {
        scanT = 0.4;
        nearJ = null;
        let best = 140 * 140;
        for (const J of jumps) {
          const dd = (J.lipX - v.pos.x) ** 2 + (J.lipZ - v.pos.z) ** 2;
          if (dd < best) {
            best = dd;
            nearJ = J;
          }
        }
      }
      if (nearJ) checkLaunch(v);
    }
    // free-form combo
    if (this.enabled && v && !busy() && !jump) {
      trackFree(v, dt);
      if (C.on) {
        C.win -= dt / 3.2;
        comboHud.set(C.mult, C.pts, C.lines, Math.max(0, C.win));
        if (C.win <= 0 && !C.airborne && C.driftT <= 0 && C.wheelieT <= 0) bankCombo();
      }
    } else if (C.on && (!v || busy())) {
      if (!v) bankCombo();
      else failCombo();
    }
    if (!v) {
      C.airT = 0;
      C.driftT = 0;
      C.wheelieT = 0;
      C.airborne = false;
    }
    void P;
  },

  /** jumpNearest(pos) → jump record | null */
  nearest(pos, maxR) {
    let best = null;
    let bd = (maxR || 1e9) ** 2;
    for (const J of jumps) {
      const dd = (J.lipX - pos.x) ** 2 + (J.lipZ - pos.z) ** 2;
      if (dd < bd) {
        bd = dd;
        best = J;
      }
    }
    return best;
  },

  /** botJump(index | id, speed = 27) — debug: put the player's vehicle on the ramp approach at speed */
  botJump(which, speed) {
    const J = typeof which === 'string' ? jumps.find((j) => j.id === which) : jumps[which | 0];
    const P = G.player;
    const v = P && P.vehicle;
    if (!J || !v) return null;
    const back = 9;
    const x = J.lipX - J.fx * back;
    const z = J.lipZ - J.fz * back;
    botMove(x, z, { yaw: J.yaw });
    const sp = speed || 27;
    const y = Math.max(v.pos.y, J.lipY - 1.2);
    if (v.setTransform) v.setTransform(x, y + 0.4, z, J.yaw);
    if (v.body && v.body.setLinvel) v.body.setLinvel({ x: J.fx * sp, y: 2.5, z: J.fz * sp }, true);
    nearJ = J;
    scanT = 0.4;
    botJ = J;
    return J;
  },

  /** trick(label, value, pts) — debug / content: add a trick to the combo meter */
  trick(label, value, pts) {
    addTrick(label, value, pts || 100);
  },
  bank: bankCombo,
  fail: failCombo,

  appItems() {
    const out = [];
    let n = 0;
    for (const J of jumps) if (done[J.id] && done[J.id].medal) n++;
    out.push({ id: 'st_sum', icon: 'ramp', iconColor: GOLD, label: 'ジャンプ台', sub: 'メダル ' + n + ' / ' + jumps.length + ' ・ 最高コンボ ' + C.best + ' pts', value: '' });
    for (const J of jumps) {
      const r = done[J.id];
      const m = r ? r.medal : 0;
      out.push({ id: J.id, icon: m ? 'medal' : 'ramp', iconColor: m ? MEDAL_COL[m] : CORAL, label: J.name, sub: r ? 'ベスト ' + r.best + 'm ・ ' + (m ? MEDAL[m] : 'メダルなし') : '未挑戦 ・ ゴールド ' + JUMP_MEDALS[0] + 'm', badge: m ? MEDAL[m] : undefined, action: () => {
        if (G.ui && G.ui.minimap) G.ui.minimap.setWaypoint(J.x - J.fx * 60, J.z - J.fz * 60);
        if (G.phone) G.phone.close();
        toast('ジャンプ台を目的地に設定した', 'info', 'route');
      } });
    }
    return out;
  },

  recordItems() {
    let best = 0;
    let n = 0;
    for (const k in done) {
      best = Math.max(best, done[k].best || 0);
      if (done[k].medal) n++;
    }
    return [
      { id: 'r_jump', icon: 'ramp', iconColor: CORAL, label: '最長ジャンプ', value: best.toFixed(1) + ' m' },
      { id: 'r_jumpn', icon: 'medal', iconColor: GOLD, label: 'ジャンプ台メダル', value: n + ' / ' + jumps.length },
      { id: 'r_combo', icon: 'star', iconColor: CYAN, label: '最高コンボ', value: C.best + ' pts' },
      { id: 'r_stuntyen', icon: 'yen', iconColor: GOLD, label: 'スタント報酬', value: yen(C.banked) },
    ];
  },

  state() {
    return { combo: C.on, pts: C.pts, mult: C.mult, tricks: C.tricks, jump: jump ? { id: jump.J.id, air: jump.air, t: jump.t, done: jump.done, cam: jump.cam, cand: jump.cand === undefined ? null : jump.cand, dropped: !!jump.dropped, touch: !!jump.touch, feed: !!jump.feed } : null, jumps: jumps.length, cleared: Object.keys(done).length, last: this.last };
  },

  save() {
    return { done: JSON.parse(JSON.stringify(done)), best: C.best, banked: C.banked };
  },
  load(d) {
    if (!d || typeof d !== 'object') return;
    if (d.done && typeof d.done === 'object') for (const k in d.done) {
      const r = d.done[k];
      if (r && typeof r === 'object') done[k] = { best: Number(r.best) || 0, medal: Math.max(0, Math.min(3, r.medal | 0)), score: r.score | 0, n: r.n | 0 };
    }
    C.best = Number(d.best) || 0;
    C.banked = Number(d.banked) || 0;
  },
  reset() {
    for (const k in done) delete done[k];
    if (jump) endJumpFx(jump);
    jump = null;
    C.on = false;
    C.best = 0;
    C.banked = 0;
    C.tricks = 0;
    this.last = null;
    near.clear();
    comboHud.hide();
  },
};

void d2;
void splash;
