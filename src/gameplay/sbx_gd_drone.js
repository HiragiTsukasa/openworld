// MUGEN CITY — camera drone (module `sandbox`, helper of gadgets.js). Player state 'drone': the
// player stands still holding the phone while the stick flies the drone (jump = up, crouch =
// down, sprint = fast, look = turn). The camera rides behind the drone (free camera mode). It
// carries a bomb (3 per flight) or grabs a loose prop / pickup below it; attack drops the cargo.
// Range 300 m from the player. Gadget / enter-exit button returns control.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { el, icon, injectCSS } from '../ui/theme.js';
import { droneModel, bombModel } from './sbx_gd_models.js';

export const DRONE_RANGE = 300;
const BOMBS = 3;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const castOpts = { groups: 0, excludeBody: null };

const D = {
  model: null,
  pad: null,
  pos: new THREE.Vector3(),
  vel: new THREE.Vector3(),
  camPos: new THREE.Vector3(),
  yaw: 0,
  bombs: BOMBS,
  cargo: null, // {kind:'bomb'|'prop'|'pickup', obj, entity}
  bombObj: null,
  falling: [], // dropped bombs {obj, pos, vel, t}
  pool: [],
  sound: null,
  active: false,
  t: 0,
  hud: null,
  dropped: 0,
  exploded: 0,
};

const CSS = `
.gd-drone{position:absolute;inset:0;pointer-events:none;z-index:2;display:none}
.gd-drone.on{display:block}
.gd-drone .c{position:absolute;width:34px;height:34px;border:2.5px solid rgba(255,255,255,.75);filter:drop-shadow(0 0 3px rgba(0,0,0,.6))}
.gd-drone .c.tl{left:16px;top:calc(var(--sat,0px) + 116px);border-right:0;border-bottom:0;border-radius:10px 0 0 0}
.gd-drone .c.tr{right:16px;top:calc(var(--sat,0px) + 116px);border-left:0;border-bottom:0;border-radius:0 10px 0 0}
.gd-drone .c.bl{left:16px;bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + 24px);border-right:0;border-top:0;border-radius:0 0 0 10px}
.gd-drone .c.br{right:16px;bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + 24px);border-left:0;border-top:0;border-radius:0 0 10px 0}
.gd-drone .x{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:2px solid rgba(45,226,230,.85);
  box-shadow:0 0 12px rgba(45,226,230,.45)}
.gd-drone .x::after{content:"";position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:#FF3D71}
.gd-drone .bar{position:absolute;left:50%;transform:translateX(-50%);top:calc(var(--sat,0px) + 124px);white-space:nowrap;display:flex;gap:8px;align-items:center;
  padding:6px 12px;border-radius:16px;background:rgba(8,10,18,.62);backdrop-filter:blur(8px);font:800 12px var(--mg-num,system-ui);color:#fff;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.gd-drone .rec{display:flex;align-items:center;gap:5px;color:#FF3D71}
.gd-drone .rec i{width:8px;height:8px;border-radius:50%;background:#FF3D71;animation:gd-blink 1s steps(2) infinite}
@keyframes gd-blink{50%{opacity:.2}}
.gd-drone .bar span{display:flex;align-items:center;gap:4px}
.gd-drone .bar span.warn{color:#FFD23F}
`;

function hud() {
  if (D.hud || !G.ui || !G.ui.layer) return D.hud;
  injectCSS('gd-drone', CSS);
  const root = el('div', { class: 'gd-drone' });
  root.innerHTML =
    '<i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i><i class="x"></i>' +
    '<div class="bar"><b class="rec"><i></i>ドローン</b><span class="bo">' + icon('bomb', 14) + '<b>3</b></span><span class="di">' + icon('signal', 14) + '<b>0 m</b></span><span class="al">' + icon('arrow_up', 14) + '<b>0 m</b></span></div>';
  G.ui.layer('hud').appendChild(root);
  D.hud = { root, bombs: root.querySelector('.bo b'), dist: root.querySelector('.di b'), distSpan: root.querySelector('.di'), alt: root.querySelector('.al b'), last: '' };
  return D.hud;
}

function bombObj() {
  return D.pool.pop() || bombModel();
}

function loadBomb() {
  if (D.cargo || D.bombs <= 0 || !D.model) return false;
  D.bombs--;
  const b = bombObj();
  b.position.set(0, 0, 0);
  D.model.userData.cargo.add(b);
  D.cargo = { kind: 'bomb', obj: b, entity: null };
  return true;
}

function release() {
  const c = D.cargo;
  if (!c) return false;
  D.cargo = null;
  if (c.kind === 'bomb') {
    const b = c.obj;
    b.getWorldPosition(_v);
    if (b.parent) b.parent.remove(b);
    b.position.copy(_v);
    if (G.scene) G.scene.add(b);
    if (D.falling.length >= 6) explodeBomb(D.falling[0], 0);
    D.falling.push({ obj: b, pos: b.position, vel: new THREE.Vector3(D.vel.x, D.vel.y - 1, D.vel.z), t: 0 });
    D.dropped++;
    if (G.audio) G.audio.play('whoosh', { pos: _v, volume: 0.5, pitch: 1.4 });
  } else if (c.kind === 'prop' && c.entity && c.entity.body) {
    const b = c.entity.body;
    b.setLinvel({ x: D.vel.x, y: D.vel.y, z: D.vel.z }, true);
    b.wakeUp && b.wakeUp();
  } else if (c.kind === 'pickup' && c.entity) {
    c.entity.resting = false;
    c.entity.vel = new THREE.Vector3(D.vel.x, D.vel.y, D.vel.z);
  }
  return true;
}

function explodeBomb(f, i) {
  const k = D.falling.indexOf(f);
  if (k >= 0) D.falling.splice(k, 1);
  _v.copy(f.pos);
  if (f.obj.parent) f.obj.parent.remove(f.obj);
  D.pool.push(f.obj);
  D.exploded++;
  if (G.combat && G.combat.explode) G.combat.explode({ x: _v.x, y: _v.y, z: _v.z }, { radius: 5.5, damage: 120, instigator: G.player || null, size: 0.8 });
  return i;
}

/** grabs a loose prop or pickup under the drone → true */
function grab() {
  if (D.cargo) return false;
  _v.set(D.pos.x, D.pos.y - 1.2, D.pos.z);
  // pickups first
  const pk = G.weapons && G.weapons.pickups && G.weapons.pickups.list;
  if (pk) {
    for (const k of pk) {
      if (!k.alive || !k.pos) continue;
      if (k.pos.distanceToSquared(_v) < 4.5) {
        D.cargo = { kind: 'pickup', obj: null, entity: k };
        return true;
      }
    }
  }
  const ph = G.physics;
  if (!ph || !ph.overlapSphere) return false;
  let best = null;
  ph.overlapSphere(_v, 2.2, (col, e) => {
    if (best || !e || e.type !== 'prop' || !e.body) return;
    const b = e.body;
    if (!b.isDynamic || !b.isDynamic()) return;
    if (b.mass && b.mass() > 400) return;
    best = e;
  });
  if (!best) return false;
  D.cargo = { kind: 'prop', obj: null, entity: best };
  return true;
}

/** hand-held controller (sticks + a little screen), built once */
function padModel() {
  const g = new THREE.Group();
  g.name = 'gd_drone_pad';
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.09), new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.55 }));
  g.add(body);
  const scr = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.004, 0.06), new THREE.MeshBasicMaterial({ color: 0x5fd6ff }));
  scr.position.set(0, 0.017, 0.004);
  g.add(scr);
  const stick = new THREE.CylinderGeometry(0.008, 0.008, 0.02, 6);
  const sm = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.4 });
  for (const x of [-0.072, 0.072]) {
    const s = new THREE.Mesh(stick, sm);
    s.position.set(x, 0.022, 0.012);
    g.add(s);
  }
  const ant = new THREE.CylinderGeometry(0.004, 0.004, 0.09, 5);
  for (const x of [-0.085, 0.085]) {
    const a = new THREE.Mesh(ant, sm);
    a.position.set(x, 0.035, 0.05);
    a.rotation.x = -0.6;
    g.add(a);
  }
  // tilted so the screen faces the pilot's eyes
  g.rotation.x = -0.55;
  return g;
}

/** the pilot stands with both thumbs on a controller (char_anim SEATS.dronePilot via 'ride') */
function pilotAnim(p) {
  const ch = p.character;
  if (!ch) return;
  p._gdAnim = 'dronePilot';
  ch.setState('ride', { seat: 'dronePilot' });
  if (!D.pad) D.pad = padModel();
  if (D.pad.parent !== ch.group) {
    // character (root) space, where the pose's hand targets are: hands at ±0.095, 1.06 m, 0.28 m ahead
    ch.group.add(D.pad);
    D.pad.position.set(0, 1.05, 0.3);
  }
}

export const droneState = {
  canInterrupt: true,
  enter(params, prev, p) {
    if (!D.model) D.model = droneModel();
    const yaw = G.cameraRig ? G.cameraRig.yaw : p.yaw;
    D.yaw = yaw;
    D.pos.set(p.pos.x + Math.sin(yaw) * 1.5, p.pos.y + 2.2 * (p.scale || 1), p.pos.z + Math.cos(yaw) * 1.5);
    D.vel.set(0, 2, 0);
    D.model.position.copy(D.pos);
    if (G.scene) G.scene.add(D.model);
    D.bombs = BOMBS;
    D.cargo = null;
    loadBomb();
    D.active = true;
    D.t = 0;
    const rig = G.cameraRig;
    if (rig) {
      rig.setMode('free');
      rig.free.yaw = yaw;
      rig.free.pitch = 0.18;
      rig.free.fov = 74;
      D.camPos.copy(D.pos);
      D.camPos.x -= Math.sin(yaw) * 2.6;
      D.camPos.z -= Math.cos(yaw) * 2.6;
      D.camPos.y += 0.9;
      rig.free.pos.copy(D.camPos);
    }
    D.sound = G.audio ? G.audio.play('prop', { pos: D.pos, loop: true, volume: 0.35, pitch: 2.4 }) : null;
    const h = hud();
    if (h) h.root.classList.add('on');
    if (G.input.setActionLabel) {
      G.input.setActionLabel('jump', { label: '上昇', icon: 'arrow_up' });
      G.input.setActionLabel('crouch', { label: '下降', icon: 'arrow_down' });
      G.input.setActionLabel('attack', { label: '落とす', icon: 'bomb' });
      G.input.setActionLabel('gadget', { label: '戻る', icon: 'back' });
    }
    p._gdAnim = '';
    pilotAnim(p);
    if (G.audio) G.audio.play('ui_open', { volume: 0.5 });
    G.events.emit('gadget:state', { id: 'drone', active: true });
  },
  exit(next, p) {
    release();
    D.active = false;
    // drop the controller pose (the seat override must not leak into the next vehicle)
    if (p._gdAnim === 'dronePilot' && p.character) p.character.setParams({ seat: null });
    if (D.pad && D.pad.parent) D.pad.parent.remove(D.pad);
    if (D.model && D.model.parent) D.model.parent.remove(D.model);
    if (D.sound && D.sound.stop) D.sound.stop(0.2);
    D.sound = null;
    if (G.cameraRig && G.cameraRig.mode === 'free') G.cameraRig.setMode('follow');
    if (D.hud) D.hud.root.classList.remove('on');
    if (G.input.setActionLabel) {
      G.input.setActionLabel('jump', null);
      G.input.setActionLabel('crouch', null);
      G.input.setActionLabel('attack', null);
      if (G.gadgets && G.gadgets._label) G.gadgets._label();
      else G.input.setActionLabel('gadget', null);
    }
    p._gdAnim = '';
    if (p.motion) p.motion.animState = null;
    G.events.emit('gadget:state', { id: 'drone', active: false });
  },
  fixedUpdate(dt, p) {
    const input = G.input;
    const m = p.motion;
    D.t += dt;
    // the pilot stands still
    m.vx = 0;
    m.vz = 0;
    m.vy = p.grounded ? -1 : (m.vy || 0) - 14.7 * dt;
    p.move(0, m.vy * dt, 0, dt);
    if (!p.alive) return;
    const can = p.controlEnabled !== false && input.context !== 'menu';
    const rig = G.cameraRig;
    const yaw = rig ? rig.free.yaw : D.yaw;
    D.yaw = yaw;
    const s = can ? input.move : { x: 0, y: 0 };
    const fast = can && input.btn('sprint').down;
    const sp = fast ? 26 : 13;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const tx = (fx * s.y - fz * s.x) * sp;
    const tz = (fz * s.y + fx * s.x) * sp;
    const ty = can ? ((input.btn('jump').down ? 1 : 0) - (input.btn('crouch').down ? 1 : 0)) * (fast ? 12 : 7) : 0;
    const k = 1 - Math.exp(-3.5 * dt);
    D.vel.x += (tx - D.vel.x) * k;
    D.vel.y += (ty - D.vel.y) * k;
    D.vel.z += (tz - D.vel.z) * k;
    // collision: stop short of walls
    const ph = G.physics;
    const step = D.vel.length() * dt;
    if (step > 1e-4 && ph && ph.spherecast) {
      castOpts.groups = ph.GROUPS.TERRAIN | ph.GROUPS.STATIC | ph.GROUPS.VEHICLE;
      castOpts.excludeBody = p.body || null;
      _d.copy(D.vel).normalize();
      const hit = ph.spherecast(D.pos, _d, 0.45, step + 0.05, castOpts);
      if (hit) {
        const n = hit.normal;
        const vn = D.vel.dot(n);
        if (vn < 0) D.vel.addScaledVector(n, -vn * 1.2);
      }
    }
    D.pos.addScaledVector(D.vel, dt);
    // ground / water clearance
    const gy = G.world ? G.world.groundAt(D.pos.x, D.pos.z) : 0;
    const wl = G.water ? G.water.level : 0;
    const floor = Math.max(gy, wl) + 0.6;
    if (D.pos.y < floor) {
      D.pos.y = floor;
      if (D.vel.y < 0) D.vel.y = 0;
    }
    if (D.pos.y > p.pos.y + 220) D.pos.y = p.pos.y + 220;
    // range
    _w.subVectors(D.pos, p.pos);
    const dist = _w.length();
    if (dist > DRONE_RANGE) D.pos.copy(p.pos).addScaledVector(_w, DRONE_RANGE / dist);
    // cargo
    if (can && input.btn('attack').pressed) {
      if (D.cargo) release();
      else if (!grab()) loadBomb();
    }
    const c = D.cargo;
    if (c && c.kind === 'prop' && c.entity && c.entity.body) {
      const b = c.entity.body;
      _v.set(D.pos.x, D.pos.y - 0.9, D.pos.z);
      b.setTranslation(_v, true);
      b.setLinvel({ x: D.vel.x, y: D.vel.y, z: D.vel.z }, true);
      b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    } else if (c && c.kind === 'pickup' && c.entity) {
      const e = c.entity;
      if (!e.alive) D.cargo = null;
      else {
        e.resting = true;
        e.vel = null;
        e.pos.set(D.pos.x, D.pos.y - 0.7, D.pos.z);
      }
    }
    if (can && (input.btn('enterExit').pressed || (input.btn('gadget').pressed && D.t > 0.3))) p.setState('foot');
  },
  update(dt, p) {
    const mdl = D.model;
    if (!mdl) return;
    const a = G.time.alpha || 1;
    mdl.position.copy(D.pos).addScaledVector(D.vel, -dt * (1 - a));
    const fwd = D.vel.x * Math.sin(D.yaw) + D.vel.z * Math.cos(D.yaw);
    const side = D.vel.x * -Math.cos(D.yaw) + D.vel.z * Math.sin(D.yaw);
    mdl.rotation.set(Math.min(0.35, Math.max(-0.35, fwd * 0.025)), D.yaw, Math.min(0.35, Math.max(-0.35, -side * 0.025)), 'YXZ');
    const r = mdl.userData.rotors;
    for (let i = 0; i < r.length; i++) r[i].rotation.y += dt * (i % 2 ? 60 : -60);
    // chase camera behind the drone
    const rig = G.cameraRig;
    if (rig && rig.mode === 'free') {
      const y = rig.free.yaw;
      const cp = Math.cos(rig.free.pitch);
      _v.set(mdl.position.x - Math.sin(y) * 2.6 * cp, mdl.position.y + 0.7 + Math.sin(rig.free.pitch) * 2.6, mdl.position.z - Math.cos(y) * 2.6 * cp);
      const k = 1 - Math.exp(-14 * Math.min(0.05, G.time.realDt || dt));
      D.camPos.lerp(_v, k);
      rig.free.pos.copy(D.camPos);
    }
    if (D.sound) {
      if (D.sound.setPos) D.sound.setPos(mdl.position);
      if (D.sound.setPitch) D.sound.setPitch(2.2 + Math.min(1, D.vel.length() / 20) * 0.8);
    }
    if (p._gdAnim !== 'dronePilot') pilotAnim(p);
    const h = D.hud;
    if (h) {
      const dist = Math.round(D.pos.distanceTo(p.pos));
      const alt = Math.round(D.pos.y - (G.world ? G.world.groundAt(D.pos.x, D.pos.z) : 0));
      const key = D.bombs + (D.cargo && D.cargo.kind === 'bomb' ? 1 : 0) + '|' + dist + '|' + alt;
      if (key !== h.last) {
        h.last = key;
        h.bombs.textContent = String(D.bombs + (D.cargo && D.cargo.kind === 'bomb' ? 1 : 0));
        h.dist.textContent = dist + ' m';
        h.alt.textContent = alt + ' m';
        h.distSpan.classList.toggle('warn', dist > DRONE_RANGE * 0.85);
      }
    }
  },
};

/** falling bombs (runs every fixed tick, state or not) */
export function tickDroneBombs(dt) {
  if (!D.falling.length) return;
  const ph = G.physics;
  for (let i = D.falling.length - 1; i >= 0; i--) {
    const f = D.falling[i];
    f.t += dt;
    f.vel.y -= 14.7 * dt;
    const step = f.vel.length() * dt;
    let boom = f.t > 12;
    if (!boom && ph && ph.raycast && step > 1e-4) {
      castOpts.groups = ph.GROUPS.TERRAIN | ph.GROUPS.STATIC | ph.GROUPS.VEHICLE | ph.GROUPS.CHARACTER | ph.GROUPS.PROP;
      castOpts.excludeBody = null;
      _d.copy(f.vel).normalize();
      const hit = ph.raycast(f.pos, _d, step + 0.15, castOpts);
      if (hit) {
        f.pos.copy(hit.point);
        boom = true;
      }
    }
    if (!boom) {
      f.pos.addScaledVector(f.vel, dt);
      const gy = G.world ? G.world.groundAt(f.pos.x, f.pos.z) : -1e9;
      if (f.pos.y <= gy + 0.1 || (G.water && f.pos.y < G.water.level - 0.5)) boom = true;
      f.obj.rotation.x += dt * 3;
    }
    if (boom) explodeBomb(f, i);
  }
}

export function droneStats() {
  return {
    active: D.active,
    pos: { x: +D.pos.x.toFixed(2), y: +D.pos.y.toFixed(2), z: +D.pos.z.toFixed(2) },
    bombs: D.bombs,
    cargo: D.cargo ? D.cargo.kind : null,
    falling: D.falling.length,
    dropped: D.dropped,
    exploded: D.exploded,
  };
}

/** clears dropped bombs (reset) */
export function clearDrone() {
  for (const f of D.falling) {
    if (f.obj.parent) f.obj.parent.remove(f.obj);
    D.pool.push(f.obj);
  }
  D.falling.length = 0;
}
