// MUGEN CITY — movement gadgets as player states (module `sandbox`, helper of gadgets.js):
//   'jetpack'    thrust / hover / strafe / boost on a regenerating fuel tank (G.gadgets.fuel)
//   'glide'      wingsuit: dive to gain speed, pull up to trade it for height, bank to turn;
//                proximity scoring (`gadget:proximity`, `gadget:glideEnd`), jump = parachute
//   'skate'      rocket boots: momentum skating with rocket boost and big hops
//   'hoverboard' board floating over ground and water, carving turns, boost, ollie
// All states move the kinematic capsule through G.player.move() and hand back to 'foot'.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { jetpackModel, wingModel, bootModel, hoverboardModel } from './sbx_gd_models.js';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const ZERO = { x: 0, y: 0 };
const castOpts = { groups: 0, excludeBody: null };
const proxEvent = { clearance: 0, speed: 0, score: 0, combo: 0 };
const endEvent = { time: 0, distance: 0, score: 0, best: 0 };

function damp(a, b, k, dt) {
  return a + (b - a) * (1 - Math.exp(-k * dt));
}
function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}
function grav() {
  const s = G.physics && Number.isFinite(G.physics.gravityScale) ? G.physics.gravityScale : 1;
  return (CONFIG.GRAVITY || -14.7) * s;
}
function canControl(p) {
  return p.controlEnabled !== false && G.input.context !== 'menu';
}
function stick(p) {
  return canControl(p) ? G.input.move : ZERO;
}
function btn(p, name) {
  return canControl(p) && G.input.btn(name).down;
}
function pressed(p, name) {
  return canControl(p) && G.input.btn(name).pressed;
}
function camYaw(p) {
  return G.cameraRig && Number.isFinite(G.cameraRig.yaw) ? G.cameraRig.yaw : p.yaw;
}
/** camera-relative stick → world (x, z) in out */
function stickWorld(p, out) {
  const s = stick(p);
  const y = camYaw(p);
  const fx = Math.sin(y);
  const fz = Math.cos(y);
  out.x = fx * s.y - fz * s.x;
  out.z = fz * s.y + fx * s.x;
  out.y = Math.min(1, Math.hypot(s.x, s.y));
  return out;
}
function turnTo(p, want, rate, dt) {
  let d = want - p.yaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  p.yaw += d * Math.min(1, rate * dt);
  return d;
}
/** character state for a gadget; `seat` = a SEATS gadget pose ridden through the 'ride' state */
function anim(p, name, seat) {
  const key = seat || name;
  if (p._gdAnim === key || !p.character) return;
  p._gdAnim = key;
  if (seat) p._gdSeat = true;
  p.character.setState(name, seat ? { seat } : undefined);
}
function leaveAnim(p) {
  // a gadget seat override must not leak into the next car / bike the player gets on
  if (p._gdSeat && p.character) p.character.setParams({ seat: null });
  p._gdSeat = false;
  p._gdAnim = '';
  if (p.motion) p.motion.animState = null; // the foot state re-applies its pose
  const g = p.character && p.character.group;
  if (g) {
    g.rotation.x = 0;
    g.rotation.z = 0;
  }
}
function labels(map) {
  if (!G.input || !G.input.setActionLabel) return;
  for (const k in map) G.input.setActionLabel(k, map[k]);
}
function noFall(p) {
  const m = p.motion;
  m.fallSpeed = 0;
  m.fallStartY = p.pos.y;
}
function handOff(p) {
  const m = p.motion;
  m.fallSpeed = 0;
  m.fallStartY = p.pos.y;
  m.fallGrace = Math.max(m.fallGrace || 0, 0.6);
}
function attach(p, obj, bone) {
  const ch = p.character;
  if (!ch || !obj) return;
  if (bone === 'root') ch.group.add(obj);
  else if (ch.attach) ch.attach(obj, bone);
}
function detach(obj) {
  if (obj && obj.parent) obj.parent.remove(obj);
}
function play(name, o) {
  return G.audio ? G.audio.play(name, o) : null;
}
function stop(h, f) {
  if (h && h.stop) h.stop(f === undefined ? 0.15 : f);
  return null;
}
function emit(name, pos, o) {
  if (G.particles) G.particles.emit(name, pos, o);
}
function infiniteFuel() {
  const sb = G.sandbox;
  return !!(sb && sb.cheats && (sb.cheats.infiniteStamina || sb.cheats.flight));
}

// ---- jetpack ---------------------------------------------------------------------------------------

const J = { model: null, sound: null, thrust: 0, groundT: 0, boost: false, fx: 0 };

export const jetpackState = {
  canInterrupt: true,
  enter(params, prev, p) {
    const m = p.motion;
    if (!J.model) J.model = jetpackModel();
    attach(p, J.model, 'chest');
    if (p.grounded || (params && params.hop)) m.vy = Math.max(m.vy || 0, 6.5);
    J.groundT = 0;
    J.thrust = 0;
    J.sound = stop(J.sound, 0);
    J.sound = play('jetpack', { pos: p.pos, loop: true, volume: 0.2 });
    labels({ jump: { label: '上昇', icon: 'arrow_up' }, crouch: { label: '下降', icon: 'arrow_down' }, sprint: { label: 'ブースト', icon: 'nitro' } });
    p._gdAnim = '';
    anim(p, 'jetpack');
    G.events.emit('gadget:state', { id: 'jetpack', active: true });
  },
  exit(next, p) {
    detach(J.model);
    if (J.model) for (const f of J.model.userData.flames) f.visible = false;
    J.sound = stop(J.sound, 0.25);
    labels({ jump: null, crouch: null, sprint: null });
    leaveAnim(p);
    handOff(p);
    G.events.emit('gadget:state', { id: 'jetpack', active: false });
  },
  fixedUpdate(dt, p) {
    const gd = G.gadgets;
    const m = p.motion;
    const up = btn(p, 'jump');
    const down = btn(p, 'crouch');
    const boost = btn(p, 'sprint');
    stickWorld(p, _w);
    const hs = boost ? 25 : 12;
    let thrust = 0;
    const hasFuel = gd.fuel > 0.002;
    if (hasFuel) {
      let ty = 0;
      if (up) {
        ty = boost ? 14 : 9;
        thrust = 1;
      } else if (down) {
        ty = -9;
        thrust = 0.25;
      } else thrust = 0.55;
      if (_w.y > 0.1) thrust = Math.max(thrust, 0.45 + (boost ? 0.4 : 0));
      m.vy = damp(m.vy || 0, ty, up ? 3.4 : 2.6, dt);
      if (!infiniteFuel()) gd.fuel = Math.max(0, gd.fuel - (thrust * 0.062 + (boost && (up || _w.y > 0.1) ? 0.05 : 0)) * dt);
      gd._fuelIdle = 0;
    } else {
      m.vy = (m.vy || 0) + grav() * dt;
    }
    m.vx = damp(m.vx || 0, _w.x * hs, 2.3, dt);
    m.vz = damp(m.vz || 0, _w.z * hs, 2.3, dt);
    J.thrust = thrust;
    J.boost = boost && thrust > 0.4;
    const grounded = p.move(m.vx * dt, m.vy * dt, m.vz * dt, dt);
    if (grounded && m.vy <= 0.6) {
      m.vy = Math.max(m.vy, -1);
      J.groundT += dt;
      if (J.groundT > 0.3 && !up) {
        p.setState('foot');
        return;
      }
    } else J.groundT = 0;
    if (thrust > 0) noFall(p);
    // face the flight direction (or the camera while hovering)
    const hv = Math.hypot(m.vx, m.vz);
    turnTo(p, hv > 1.5 ? Math.atan2(m.vx, m.vz) : camYaw(p), hv > 1.5 ? 6 : 2, dt);
  },
  update(dt, p) {
    const ch = p.character;
    if (!ch) return;
    anim(p, 'jetpack');
    const m = p.motion;
    const fwd = (m.vx * Math.sin(p.yaw) + m.vz * Math.cos(p.yaw)) / 12;
    ch.setParams({ lean: clamp(fwd, -0.6, 1.4), turn: 0, speed: 0 });
    const mdl = J.model;
    const t = J.thrust;
    if (mdl) {
      const fl = mdl.userData.flames;
      for (let i = 0; i < fl.length; i++) {
        const f = fl[i];
        f.visible = t > 0.05;
        if (f.visible) {
          const k = (0.55 + t * 0.7 + (J.boost ? 0.45 : 0)) * (0.85 + Math.random() * 0.3);
          f.scale.set(1, k, 1);
        }
      }
      J.fx += dt;
      if (t > 0.05 && J.fx > (G.quality && G.quality.level === 'low' ? 0.07 : 0.035)) {
        J.fx = 0;
        for (let i = 0; i < fl.length; i++) {
          fl[i].getWorldPosition(_v);
          _d.set(0, -1, 0).applyQuaternion(fl[i].getWorldQuaternion(_q));
          emit('flame_jet', _v, { dir: _d, count: 1, scale: 0.35 + t * 0.25, velocity: p.velocity });
        }
        if (Math.random() < 0.2) emit('exhaust', _v, { count: 1, scale: 0.6 });
        // ground blast
        const gy = G.world ? G.world.groundAt(p.pos.x, p.pos.z) : -1e9;
        if (p.pos.y - gy < 4 && t > 0.4) {
          _v.set(p.pos.x, gy + 0.05, p.pos.z);
          emit('dust_ring', _v, { count: 3, scale: 0.6 });
        }
      }
    }
    if (J.sound) {
      if (J.sound.setPos) J.sound.setPos(p.pos);
      if (J.sound.setVolume) J.sound.setVolume(t > 0 ? 0.25 + t * 0.55 + (J.boost ? 0.15 : 0) : 0.05);
      if (J.sound.setPitch) J.sound.setPitch(0.9 + t * 0.2 + (J.boost ? 0.15 : 0));
    }
  },
};
const _q = new THREE.Quaternion();

// ---- wingsuit glide ------------------------------------------------------------------------------------

const W = { arms: null, legs: null, s: 20, pitch: 0.3, heading: 0, t: 0, dist: 0, score: 0, combo: 0, best: 0, probe: 0, proxT: 0, evT: 0, sound: null, turn: 0, lastX: 0, lastZ: 0, clearance: 99 };

/** true when a parachute can be opened (item carried or the parachute gadget owned) */
function parachuteReady() {
  const inv = G.inventory;
  if (inv && inv.has && inv.has('parachute')) return true;
  const gd = G.gadgets;
  return !!(gd && gd.owned && gd.owned.has('parachute'));
}
export function openParachute(p) {
  const inv = G.inventory;
  if (!parachuteReady()) return false;
  if (inv && inv.has && !inv.has('parachute') && inv.give) inv.give('parachute', 1);
  return p.setState('parachute');
}

export const glideState = {
  canInterrupt: true,
  enter(params, prev, p) {
    const m = p.motion;
    if (!W.arms) {
      W.arms = wingModel();
      W.legs = W.arms.userData.legs;
    }
    attach(p, W.arms, 'chest');
    attach(p, W.legs, 'hips');
    const hs = Math.hypot(m.vx || 0, m.vz || 0);
    W.s = clamp(Math.hypot(hs, m.vy || 0), 14, 60);
    W.pitch = 0.35;
    W.heading = hs > 2 ? Math.atan2(m.vx, m.vz) : p.yaw;
    W.t = 0;
    W.dist = 0;
    W.score = 0;
    W.combo = 0;
    W.best = 0;
    W.proxT = 0;
    W.evT = 0;
    W.turn = 0;
    W.lastX = p.pos.x;
    W.lastZ = p.pos.z;
    W.sound = stop(W.sound, 0);
    W.sound = play('wind', { loop: true, volume: 0.15 });
    labels({ jump: parachuteReady() ? { label: 'パラシュート', icon: 'parachute' } : null, crouch: { label: 'やめる', icon: 'close' } });
    p._gdAnim = '';
    anim(p, 'glide');
    play('whoosh', { pos: p.pos, volume: 0.6 });
    G.events.emit('gadget:state', { id: 'glide', active: true });
  },
  exit(next, p) {
    detach(W.arms);
    detach(W.legs);
    W.sound = stop(W.sound, 0.4);
    labels({ jump: null, crouch: null });
    if (G.renderer && G.renderer.post) G.renderer.post.set('speedLines', 0);
    leaveAnim(p);
    const m = p.motion;
    const h = W.s * Math.cos(W.pitch);
    m.vx = Math.sin(W.heading) * h;
    m.vz = Math.cos(W.heading) * h;
    m.vy = -W.s * Math.sin(W.pitch);
    handOff(p);
    endEvent.time = +W.t.toFixed(2);
    endEvent.distance = Math.round(W.dist);
    endEvent.score = Math.round(W.score);
    endEvent.best = Math.round(W.best);
    G.events.emit('gadget:glideEnd', endEvent);
    if (W.score >= 100 && G.ui && G.ui.notify) G.ui.notify('ニアミス ' + Math.round(W.score) + 'pt', { icon: 'wing', type: 'good', duration: 2.2 });
    G.events.emit('gadget:state', { id: 'glide', active: false });
  },
  fixedUpdate(dt, p) {
    const m = p.motion;
    const s = stick(p);
    W.t += dt;
    // pitch: push = dive, pull = flare
    let tp = 0.3 + s.y * 0.55;
    if (W.s < 10) tp = Math.max(tp, 0.75); // stall: the nose drops
    W.pitch = damp(W.pitch, tp, 2.4, dt);
    W.turn = damp(W.turn, s.x, 4, dt);
    W.heading -= W.turn * (1.1 + Math.min(1, W.s / 40) * 0.5) * dt;
    const g = -grav();
    const sp = Math.sin(W.pitch);
    const acc = g * sp - 0.0046 * W.s * W.s - 0.5 - Math.abs(W.turn) * 0.8;
    W.s = clamp(W.s + acc * dt, 5, 72);
    const h = W.s * Math.cos(W.pitch);
    m.vx = Math.sin(W.heading) * h;
    m.vz = Math.cos(W.heading) * h;
    m.vy = -W.s * sp - (W.s < 12 ? (12 - W.s) * 0.6 : 0);
    const grounded = p.move(m.vx * dt, m.vy * dt, m.vz * dt, dt);
    p.yaw = W.heading;
    const dx = p.pos.x - W.lastX;
    const dz = p.pos.z - W.lastZ;
    W.dist += Math.sqrt(dx * dx + dz * dz);
    W.lastX = p.pos.x;
    W.lastZ = p.pos.z;
    noFall(p);
    // touch down / crash
    const blocked = !!m.blocked;
    if (grounded || blocked) {
      const fast = W.s > 30 && (blocked || W.pitch > 0.3);
      p.setState('foot');
      if (fast) {
        if (G.combat && G.combat.dealDamage) G.combat.dealDamage(p, Math.min(80, (W.s - 30) * 2.5), { type: 'fall' });
        _v.set(m.vx * 0.4, 3, m.vz * 0.4);
        if (p.ragdoll) p.ragdoll({ impulse: _v, duration: 2, force: true });
      }
      return;
    }
    // water
    const wl = G.water ? G.water.level : 0;
    if (G.world && G.world.isWater && G.world.isWater(p.pos.x, p.pos.z) && p.pos.y < wl + 0.6) {
      p.setState('foot');
      return;
    }
    if (pressed(p, 'jump') && openParachute(p)) return;
    if (pressed(p, 'crouch')) {
      p.setState('foot');
      return;
    }
    proximity(p, dt);
  },
  update(dt, p) {
    const ch = p.character;
    if (!ch) return;
    anim(p, W.pitch > 0.7 ? 'skydive' : 'glide');
    ch.setParams({ turn: W.turn, lean: 0, speed: 0 });
    const k = clamp((W.s - 20) / 40, 0, 0.65) + (W.clearance < 8 ? 0.15 : 0);
    if (G.renderer && G.renderer.post) G.renderer.post.set('speedLines', k);
    if (W.sound) {
      if (W.sound.setVolume) W.sound.setVolume(0.12 + clamp(W.s / 60, 0, 1) * 0.6);
      if (W.sound.setPitch) W.sound.setPitch(0.8 + clamp(W.s / 70, 0, 1) * 0.5);
    }
    // body bank visual
    if (ch.group) ch.group.rotation.z = -W.turn * 0.35;
  },
};

/** near-miss scoring: clearance to terrain / buildings below and to the sides */
function proximity(p, dt) {
  W.probe += dt;
  if (W.probe < 0.1) return;
  W.probe = 0;
  const ph = G.physics;
  if (!ph || !ph.raycast) return;
  castOpts.groups = ph.GROUPS.TERRAIN | ph.GROUPS.STATIC;
  castOpts.excludeBody = p.body || null;
  _v.set(p.pos.x, p.pos.y + 0.4, p.pos.z);
  let c = 99;
  let hit = ph.raycast(_v, DOWN, 12, castOpts);
  if (hit) c = Math.min(c, hit.distance);
  // alternate left / right probes
  const side = (W.t * 10) & 1 ? 1 : -1;
  _d.set(-Math.cos(W.heading) * side, -0.15, Math.sin(W.heading) * side).normalize();
  hit = ph.raycast(_v, _d, 10, castOpts);
  if (hit) c = Math.min(c, hit.distance);
  W.clearance = c;
  if (c < 9 && W.s > 20) {
    W.proxT += 0.1;
    W.combo += 1;
    const pts = (9 - c) * W.s * 0.06 * (1 + Math.min(4, W.combo * 0.05));
    W.score += pts;
    W.evT += 0.1;
    if (W.evT >= 0.5) {
      W.evT = 0;
      proxEvent.clearance = +c.toFixed(2);
      proxEvent.speed = +W.s.toFixed(1);
      proxEvent.score = Math.round(W.score);
      proxEvent.combo = W.combo;
      G.events.emit('gadget:proximity', proxEvent);
    }
  } else {
    if (W.combo > W.best) W.best = W.combo;
    W.combo = 0;
  }
}

// ---- ground gadgets (rocket boots / hoverboard) --------------------------------------------------------

const K = { s: 0, heading: 0, vy: 0, boots: null, board: null, boost: false, sound: null, fx: 0, air: 0, lean: 0, bob: 0, onWater: false };

function groundGadgetEnter(p, kind) {
  const m = p.motion;
  K.s = Math.hypot(m.vx || 0, m.vz || 0);
  K.heading = K.s > 1 ? Math.atan2(m.vx, m.vz) : p.yaw;
  K.vy = m.vy || 0;
  K.air = 0;
  K.lean = 0;
  K.onWater = false;
  K.sound = stop(K.sound, 0);
  p._gdAnim = '';
  labels({ sprint: { label: kind === 'skate' ? 'ロケット' : 'ブースト', icon: 'nitro' }, jump: { label: kind === 'skate' ? 'ジャンプ' : 'オーリー', icon: 'jump' } });
}

function groundGadgetExit(p) {
  K.sound = stop(K.sound, 0.2);
  labels({ sprint: null, jump: null });
  leaveAnim(p);
  const m = p.motion;
  m.vx = Math.sin(K.heading) * K.s;
  m.vz = Math.cos(K.heading) * K.s;
  m.vy = K.vy;
  handOff(p);
}

/** shared momentum model: returns grounded */
function groundGadgetTick(dt, p, o) {
  stickWorld(p, _w);
  const boost = btn(p, 'sprint') && (o.boostFuel ? G.gadgets.fuel > 0.01 : true);
  K.boost = boost && _w.y > 0.05;
  if (_w.y > 0.08) {
    const want = Math.atan2(_w.x, _w.z);
    let d = want - K.heading;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const rate = o.turn / (1 + K.s * 0.03);
    const step = clamp(d, -rate * dt, rate * dt);
    K.heading += step;
    K.lean = damp(K.lean, clamp(step / Math.max(1e-3, dt) * 0.25, -1, 1), 6, dt);
    const target = (K.boost ? o.boost : o.max) * _w.y;
    if (K.s < target) K.s = Math.min(target, K.s + (K.boost ? o.boostAcc : o.acc) * dt);
    else K.s = Math.max(target, K.s - o.drag * 0.5 * dt);
    // hard reverse = brake
    if (Math.abs(d) > 2.4) K.s = Math.max(0, K.s - o.brake * dt);
  } else {
    K.s = Math.max(0, K.s - o.drag * dt);
    K.lean = damp(K.lean, 0, 5, dt);
  }
  if (K.boost && o.boostFuel && !infiniteFuel()) G.gadgets.fuel = Math.max(0, G.gadgets.fuel - 0.08 * dt);
  const m = p.motion;
  const water = o.water && G.world && G.world.isWater && G.world.isWater(p.pos.x, p.pos.z);
  const wl = G.water ? G.water.level : 0;
  K.onWater = false;
  if (water && p.pos.y < wl + 0.6) {
    // ride on the surface
    K.onWater = true;
    const wy = wl + (G.water && G.water.heightAt ? G.water.heightAt(p.pos.x, p.pos.z) - wl : 0) * 0.6;
    K.vy = (wy - p.pos.y) * 8;
    K.air = 0;
    if (pressed(p, 'jump')) K.vy = o.jump;
  } else if (p.grounded && K.vy <= 0.5) {
    K.vy = -2;
    K.air = 0;
    if (pressed(p, 'jump')) {
      K.vy = K.boost ? o.jump * 1.35 : o.jump;
      if (G.audio) G.audio.play('jump', { pos: p.pos, volume: 0.6 });
    }
  } else {
    K.air += dt;
    K.vy += grav() * dt;
  }
  const vx = Math.sin(K.heading) * K.s;
  const vz = Math.cos(K.heading) * K.s;
  const grounded = p.move(vx * dt, K.vy * dt, vz * dt, dt);
  if (m.blocked && K.s > 6) {
    if (K.s > 22 && G.audio) G.audio.play('hit_body', { pos: p.pos, volume: 0.7 });
    K.s *= 0.25;
  }
  m.vx = vx;
  m.vz = vz;
  m.vy = K.vy;
  p.yaw = K.heading;
  noFall(p);
  return grounded;
}

const SKATE = { max: 13, boost: 31, acc: 7, boostAcc: 16, drag: 2.2, brake: 16, turn: 4.2, jump: 9.5, water: false, boostFuel: true };
const BOARD = { max: 17, boost: 28, acc: 8, boostAcc: 12, drag: 1.4, brake: 12, turn: 3.2, jump: 8.5, water: true, boostFuel: false };

export const skateState = {
  canInterrupt: true,
  enter(params, prev, p) {
    if (!K.boots) K.boots = [bootModel(), bootModel()];
    attach(p, K.boots[0], 'footL');
    attach(p, K.boots[1], 'footR');
    groundGadgetEnter(p, 'skate');
    G.events.emit('gadget:state', { id: 'skate', active: true });
  },
  exit(next, p) {
    if (K.boots) for (const b of K.boots) {
      b.userData.flame.visible = false;
      detach(b);
    }
    groundGadgetExit(p);
    G.events.emit('gadget:state', { id: 'skate', active: false });
  },
  fixedUpdate(dt, p) {
    groundGadgetTick(dt, p, SKATE);
    // deep water: swim
    if (G.world && G.world.isWater && G.world.isWater(p.pos.x, p.pos.z) && p.pos.y < (G.water ? G.water.level : 0) - 0.6) p.setState('foot');
  },
  update(dt, p) {
    const ch = p.character;
    if (!ch) return;
    const air = K.air > 0.15;
    if (air) anim(p, K.vy > 0 ? 'jump' : 'fall');
    else anim(p, 'ride', 'skate');
    ch.setParams({ speed: air ? Math.min(1.3, K.s * 0.12) : K.s, lean: K.boost ? 1 : 0, turn: K.lean });
    if (ch.group) ch.group.rotation.z = -K.lean * 0.25;
    if (K.boots) {
      for (const b of K.boots) {
        const f = b.userData.flame;
        f.visible = K.boost;
        if (K.boost) f.scale.set(1, 0.7 + Math.random() * 0.6, 1);
      }
      K.fx += dt;
      if (K.boost && K.fx > 0.05) {
        K.fx = 0;
        for (const b of K.boots) {
          b.userData.flame.getWorldPosition(_v);
          emit('flame_jet', _v, { count: 1, scale: 0.18, dir: _d.set(-Math.sin(K.heading), 0.1, -Math.cos(K.heading)) });
        }
        if (!air) emit('spark', _v, { count: 1, scale: 0.5 });
      }
    }
    if (K.boost && !K.sound) K.sound = play('jetpack', { pos: p.pos, loop: true, volume: 0.35 });
    else if (!K.boost && K.sound) K.sound = stop(K.sound, 0.2);
    if (K.sound && K.sound.setPos) K.sound.setPos(p.pos);
  },
};

export const hoverboardState = {
  canInterrupt: true,
  enter(params, prev, p) {
    if (!K.board) K.board = hoverboardModel();
    attach(p, K.board, 'root');
    K.bob = 0;
    groundGadgetEnter(p, 'hoverboard');
    K.sound = play('jetpack', { pos: p.pos, loop: true, volume: 0.08 });
    G.events.emit('gadget:state', { id: 'hoverboard', active: true });
  },
  exit(next, p) {
    detach(K.board);
    groundGadgetExit(p);
    G.events.emit('gadget:state', { id: 'hoverboard', active: false });
  },
  fixedUpdate(dt, p) {
    groundGadgetTick(dt, p, BOARD);
  },
  update(dt, p) {
    const ch = p.character;
    if (!ch) return;
    const air = K.air > 0.25;
    anim(p, 'ride', 'hoverboard');
    K.tuck = damp(K.tuck || 0, air ? 1 : K.boost ? 0.35 : 0, 6, dt);
    ch.setParams({ speed: 0, lean: K.tuck, turn: K.lean });
    K.bob += dt;
    const lift = 0.38 + Math.sin(K.bob * 2.6) * 0.035;
    const g = ch.group;
    if (g) {
      // the capsule rolls on the ground; the rider and board float above it
      g.position.y += lift * (p.scale || 1);
      g.rotation.z = -K.lean * 0.18;
    }
    const b = K.board;
    if (b) {
      b.position.set(0, 0.0, 0);
      b.rotation.set(clamp(-K.vy * 0.03, -0.3, 0.3), Math.PI / 2 * 0, -K.lean * 0.25);
      const pads = b.userData.pads;
      for (let i = 0; i < pads.length; i++) pads[i].scale.setScalar(0.85 + Math.random() * 0.2 + (K.boost ? 0.25 : 0));
    }
    K.fx += dt;
    if (K.fx > 0.06 && K.s > 6) {
      K.fx = 0;
      _v.set(p.pos.x - Math.sin(K.heading) * 0.6, p.pos.y + 0.05, p.pos.z - Math.cos(K.heading) * 0.6);
      emit(K.onWater ? 'spray' : 'dust_small', _v, { count: K.onWater ? 2 : 1, scale: 0.6 + K.s * 0.02 });
    }
    if (K.sound) {
      if (K.sound.setPos) K.sound.setPos(p.pos);
      if (K.sound.setVolume) K.sound.setVolume(0.06 + Math.min(1, K.s / 28) * 0.22);
      if (K.sound.setPitch) K.sound.setPitch(1.4 + Math.min(1, K.s / 28) * 0.5);
    }
  },
};

/** glide / jetpack / skate / hoverboard live state for tests and the HUD */
export function moveStats() {
  return {
    jetpack: { thrust: +J.thrust.toFixed(2) },
    glide: { speed: +W.s.toFixed(1), pitch: +W.pitch.toFixed(2), time: +W.t.toFixed(2), distance: Math.round(W.dist), score: Math.round(W.score), clearance: +W.clearance.toFixed(1) },
    ground: { speed: +K.s.toFixed(1), boost: K.boost, onWater: K.onWater },
  };
}
