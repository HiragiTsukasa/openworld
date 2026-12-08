// MUGEN CITY — tool gadgets (module `sandbox`, helper of gadgets.js): scanner pulse, megaphone
// (crowd follow / scatter / dance), boombox ('music' stimulus, dancers, radio), time-stop watch
// (bullet time with cooldown), portal pair, magnet glove, flashlight. Each tool is a function the
// gadget button calls plus a per-tick update; everything spawned is bounded and pooled.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { boomboxModel, portalModel, pulseRing, magnetModel } from './sbx_gd_models.js';

const EXPLOSIVE_PROPS = ['explosive_barrel', 'gas_canister'];

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const castOpts = { groups: 0, excludeBody: null };
const tmp = [];

function notify(text, ic, type) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { icon: ic || 'gadget', type: type || 'info', duration: 2 });
}
function sfx(name, o) {
  if (G.audio) G.audio.play(name, o);
}
function camAim(p, maxDist, groups) {
  const cam = G.camera;
  const ph = G.physics;
  if (!cam || !ph || !ph.raycast) return null;
  cam.updateMatrixWorld();
  _v.setFromMatrixPosition(cam.matrixWorld);
  _d.set(0, 0.08, 0.5).unproject(cam).sub(_v).normalize();
  castOpts.groups = groups;
  castOpts.excludeBody = p.body || null;
  const toP = _w.subVectors(p.pos, _v).dot(_d);
  if (toP > 0) _v.addScaledVector(_d, Math.max(0, toP - 0.5));
  return ph.raycast(_v, _d, maxDist, castOpts);
}
function hostile(n) {
  if (!n || !n.alive) return false;
  if (n.hired || (n.sbxMode && n.sbxMode !== 'hostile')) return n.target === G.player;
  if (n.sbxMode === 'hostile' || n.faction === 'police' || n.faction === 'swat' || n.faction === 'military') return true;
  if (n.target && n.target === G.player) return true;
  return typeof n.faction === 'string' && n.faction.indexOf('gang') === 0;
}

// ---- scanner --------------------------------------------------------------------------------------

const SC = { ring: null, t: -1, cool: 0, markers: [], markT: 0, last: null };

export function scan(p) {
  if (!p) return null;
  if (SC.cool > 0) return null;
  SC.cool = 3;
  if (!SC.ring) SC.ring = pulseRing();
  if (G.scene && !SC.ring.parent) G.scene.add(SC.ring);
  SC.ring.position.set(p.pos.x, p.pos.y + 0.3, p.pos.z);
  SC.ring.visible = true;
  SC.t = 0;
  sfx('camera_zoom', { volume: 0.6, pitch: 1.4 });
  sfx('bell', { volume: 0.35, pitch: 1.8 });
  clearScanMarkers();
  const res = { npcs: 0, hostiles: 0, vehicles: 0, pickups: 0, explosives: 0, animals: 0 };
  const mk = G.ui && G.ui.marker;
  const add = (o) => {
    if (!mk || SC.markers.length >= 24) return;
    const id = 'gd_scan_' + SC.markers.length;
    mk.add(Object.assign({ id, distance: true, edge: false, maxDist: 160 }, o));
    SC.markers.push(id);
  };
  if (G.npcs && G.npcs.query) {
    G.npcs.query(p.pos, 90, tmp);
    for (const n of tmp) {
      res.npcs++;
      if (hostile(n)) {
        res.hostiles++;
        add({ entity: n, icon: n.faction === 'police' ? 'police' : 'skull', color: '#FF3D71', height: 2.3 });
      }
    }
    tmp.length = 0;
  }
  if (G.vehicles && G.vehicles.inRadius) {
    G.vehicles.inRadius(p.pos, 90, tmp);
    res.vehicles = tmp.length;
    tmp.length = 0;
  }
  if (G.animals && G.animals.list) for (const a of G.animals.list) if (a.alive !== false && a.pos && a.pos.distanceToSquared(p.pos) < 8100) res.animals++;
  const pk = G.weapons && G.weapons.pickups && G.weapons.pickups.list;
  if (pk) {
    for (const k of pk) {
      if (!k.alive || !k.pos || k.pos.distanceToSquared(p.pos) > 14400) continue;
      res.pickups++;
      add({ pos: k.pos, icon: k.kind === 'money' ? 'yen' : k.kind === 'weapon' ? 'weapon' : k.kind === 'health' ? 'heart' : 'gift', color: '#FFD23F', height: 1.2 });
    }
  }
  if (G.props && G.props.query) {
    for (const k of EXPLOSIVE_PROPS) {
      const list = G.props.query(p.pos, 50, k) || [];
      for (const e of list) {
        if (!e || e.broken || e.alive === false) continue;
        res.explosives++;
        if (res.explosives <= 6) add({ entity: e, icon: 'fire', color: '#FF7A45', height: 1.6 });
      }
    }
  }
  SC.markT = 8;
  SC.last = res;
  notify('スキャン: 人 ' + res.npcs + ' (危険 ' + res.hostiles + ')・車 ' + res.vehicles + '・アイテム ' + res.pickups, 'scanner');
  G.events.emit('gadget:scan', res);
  return res;
}
function clearScanMarkers() {
  const mk = G.ui && G.ui.marker;
  if (mk) for (const id of SC.markers) mk.remove(id);
  SC.markers.length = 0;
}
function tickScan(dt) {
  if (SC.cool > 0) SC.cool -= dt;
  if (SC.t >= 0 && SC.ring) {
    SC.t += dt;
    const k = SC.t / 1.6;
    if (k >= 1) {
      SC.t = -1;
      SC.ring.visible = false;
    } else {
      const r = 2 + k * 118;
      SC.ring.scale.set(r, r, 1);
      SC.ring.material.opacity = 0.85 * (1 - k);
      const p = G.player;
      if (p) SC.ring.position.set(p.pos.x, p.pos.y + 0.3, p.pos.z);
    }
  }
  if (SC.markT > 0) {
    SC.markT -= dt;
    if (SC.markT <= 0) clearScanMarkers();
  }
}

// ---- megaphone -----------------------------------------------------------------------------------------

const MEGA_LINES = { follow: 'みんな、ついて来い!', scatter: '逃げろー!', dance: 'さあ、踊れ!' };
const MG = { list: [], uses: 0 };

/** megaphone(mode) → number of people that react ('follow' | 'scatter' | 'dance') */
export function megaphone(mode) {
  const p = G.player;
  if (!p || !G.npcs || !G.npcs.query) return 0;
  const m = MEGA_LINES[mode] ? mode : 'follow';
  MG.uses++;
  if (G.ui && G.ui.speechBubble) G.ui.speechBubble(p, MEGA_LINES[m], 2.2, { style: 'shout', force: true });
  sfx('horn', { pos: p.pos, volume: 0.45, pitch: 1.7 });
  G.npcs.query(p.pos, 32, tmp, (n) => n.alive && !n.vehicle && !n.hired && n.state !== 'ragdoll');
  tmp.sort((a, b) => a.pos.distanceToSquared(p.pos) - b.pos.distanceToSquared(p.pos));
  let count = 0;
  const now = G.time.game;
  for (let i = 0; i < tmp.length && count < 14; i++) {
    const n = tmp[i];
    try {
      if (m === 'follow') {
        n.follow(p, 2 + (count % 5) * 0.8);
        track(n, 'follow', now + 30);
      } else if (m === 'scatter') {
        n.flee(p, 10);
      } else {
        n.setBehavior('scripted', { react: true });
        if (n.setAnim) n.setAnim('dance' + (1 + (count % 3)), 0.3);
        track(n, 'dance', now + 16);
      }
      if (count < 3 && n.say) n.say(m === 'scatter' ? 'scream' : m === 'dance' ? 'cheer' : 'ok', { force: true });
      count++;
    } catch (_) {
      /* npc refused */
    }
  }
  tmp.length = 0;
  if (m === 'scatter' && G.npcs.emit) G.npcs.emit('scream', p.pos, 30, 0.9, p);
  G.events.emit('gadget:megaphone', { mode: m, count });
  return count;
}
function track(n, mode, until) {
  for (const r of MG.list) {
    if (r.n === n) {
      r.mode = mode;
      r.until = until;
      return;
    }
  }
  if (MG.list.length > 40) MG.list.shift();
  MG.list.push({ n, mode, until });
}
function restoreNpc(n) {
  if (!n || !n.alive) return;
  try {
    n.setBehavior('wander');
  } catch (_) {
    /* ignore */
  }
}
function tickMegaphone() {
  const now = G.time.game;
  for (let i = MG.list.length - 1; i >= 0; i--) {
    const r = MG.list[i];
    if (!r.n.alive || now >= r.until) {
      MG.list.splice(i, 1);
      if (r.n.alive && (r.n.behavior === 'scripted' || r.n.behavior === 'follow' || r.mode === 'follow')) restoreNpc(r.n);
    }
  }
}
export function megaphoneMenu() {
  if (!G.ui || !G.ui.wheel) return megaphone('follow');
  G.ui.wheel({
    title: 'メガホン',
    items: [
      { id: 'follow', label: 'ついて来い', icon: 'users' },
      { id: 'scatter', label: '散れ', icon: 'run' },
      { id: 'dance', label: '踊れ', icon: 'dance' },
    ],
    onSelect: (id) => megaphone(id),
  });
  return 0;
}

// ---- boombox ------------------------------------------------------------------------------------------

const BX = { list: [], pool: [], near: false, radioPrev: -1, placed: 0 };
const MAX_BOOMBOX = 2;

/** placeBoombox(player) → record | 'removed' | null */
export function placeBoombox(p) {
  if (!p) return null;
  for (const b of BX.list) {
    if (b.pos.distanceToSquared(p.pos) < 9) {
      removeBoombox(b);
      notify('ラジカセを片付けた', 'boombox');
      return 'removed';
    }
  }
  if (BX.list.length >= MAX_BOOMBOX) removeBoombox(BX.list[0]);
  const x = p.pos.x + Math.sin(p.yaw) * 1.3;
  const z = p.pos.z + Math.cos(p.yaw) * 1.3;
  let y = G.world ? G.world.groundAt(x, z) : p.pos.y;
  if (!Number.isFinite(y) || Math.abs(y - p.pos.y) > 1.5) y = p.pos.y;
  const obj = BX.pool.pop() || boomboxModel();
  obj.position.set(x, y, z);
  obj.rotation.set(0, p.yaw + Math.PI, 0);
  if (G.scene) G.scene.add(obj);
  const rec = { type: 'prop', kind: 'boombox', name: 'ラジカセ', sbxBoombox: true, alive: true, health: 40, pos: new THREE.Vector3(x, y + 0.25, z), yaw: p.yaw + Math.PI, obj, col: null, t: 0, stimT: 0, danceT: 0, dancers: [] };
  const ph = G.physics;
  if (ph && ph.addStatic && ph.RAPIER) {
    try {
      rec.col = ph.addStatic(ph.RAPIER.ColliderDesc.cuboid(0.4, 0.24, 0.12), { pos: { x, y: y + 0.24, z }, rot: rec.yaw, entity: rec });
    } catch (_) {
      rec.col = null;
    }
  }
  rec.takeDamage = (n) => {
    rec.health -= n;
    if (rec.health <= 0) removeBoombox(rec, true);
    return n;
  };
  BX.list.push(rec);
  BX.placed++;
  sfx('ui_open', { pos: rec.pos, volume: 0.6 });
  G.events.emit('gadget:boombox', { boombox: rec, placed: true });
  return rec;
}

/** removeBoombox(rec, broken) → bool */
export function removeBoombox(rec, broken) {
  const i = BX.list.indexOf(rec);
  if (i < 0) return false;
  BX.list.splice(i, 1);
  rec.alive = false;
  if (rec.obj.parent) rec.obj.parent.remove(rec.obj);
  BX.pool.push(rec.obj);
  if (rec.col && G.physics) G.physics.remove(rec.col);
  rec.col = null;
  for (const n of rec.dancers) restoreNpc(n);
  rec.dancers.length = 0;
  if (broken && G.particles) G.particles.emit('debris_metal', rec.pos, { count: 8 });
  if (!BX.list.length) radioNear(false);
  G.events.emit('gadget:boombox', { boombox: rec, placed: false });
  return true;
}

function radioNear(on) {
  const r = G.radio;
  if (on === BX.near || !r || !r.setStation) return;
  BX.near = on;
  try {
    if (on) {
      BX.radioPrev = Number.isFinite(r.index) ? r.index : -1;
      if (BX.radioPrev < 0) r.setStation(1 % Math.max(1, (r.stations || []).length || 1));
    } else if (BX.radioPrev < 0) r.setStation(null);
  } catch (_) {
    /* radio unavailable */
  }
}

function tickBoombox(dt) {
  if (!BX.list.length) return;
  const p = G.player;
  let near = false;
  for (const b of BX.list) {
    b.t += dt;
    const beat = Math.abs(Math.sin(b.t * 7.6));
    const bars = b.obj.userData.bars;
    for (let i = 0; i < bars.length; i++) bars[i].scale.y = 0.3 + Math.abs(Math.sin(b.t * (5 + i * 1.7) + i)) * 1.4;
    const cs = 1 + beat * 0.18;
    if (b.obj.userData.coneL) b.obj.userData.coneL.scale.set(cs, 1, cs);
    if (b.obj.userData.coneR) b.obj.userData.coneR.scale.set(cs, 1, cs);
    b.stimT -= dt;
    if (b.stimT <= 0) {
      b.stimT = 2;
      if (G.npcs && G.npcs.emit) G.npcs.emit('music', b.pos, 26, 0.8, b);
    }
    b.danceT -= dt;
    if (b.danceT <= 0 && G.npcs && G.npcs.query) {
      b.danceT = 1.5;
      G.npcs.query(b.pos, 14, tmp, (n) => n.alive && !n.vehicle && !n.hired && n.behavior !== 'flee' && n.behavior !== 'fight');
      for (const n of tmp) {
        if (b.dancers.length >= 10) break;
        if (b.dancers.indexOf(n) >= 0) continue;
        try {
          n.setBehavior('scripted', { react: true });
          if (n.setAnim) n.setAnim('dance' + (1 + (b.dancers.length % 3)), 0.4);
          n.yaw = Math.atan2(b.pos.x - n.pos.x, b.pos.z - n.pos.z);
          b.dancers.push(n);
        } catch (_) {
          /* ignore */
        }
      }
      tmp.length = 0;
      for (let i = b.dancers.length - 1; i >= 0; i--) if (!b.dancers[i].alive || b.dancers[i].behavior !== 'scripted') b.dancers.splice(i, 1);
    }
    if (p && p.state !== 'vehicle' && p.pos.distanceToSquared(b.pos) < 900) near = true;
  }
  radioNear(near);
}

// ---- time-stop watch ----------------------------------------------------------------------------------

export const TIMEWATCH = { duration: 6, cooldown: 20, scale: 0.2 };
const TW = { active: false, t: 0, cool: 0, release: null, uses: 0 };

/** timeStop() → true when bullet time started (false while cooling down; ends early if active) */
export function timeStop() {
  if (TW.active) {
    endTimeStop();
    return false;
  }
  if (TW.cool > 0) {
    notify('タイムウォッチ 充電中 ' + Math.ceil(TW.cool) + '秒', 'watch', 'bad');
    return false;
  }
  TW.active = true;
  TW.t = TIMEWATCH.duration;
  TW.uses++;
  TW.release = G.time.pushScale ? G.time.pushScale(TIMEWATCH.scale) : null;
  const post = G.renderer && G.renderer.post;
  if (post) {
    post.set('saturation', 0.35);
    post.set('tint', 0xc8dcff);
    post.set('radialBlur', 0.35);
  }
  sfx('camera_zoom', { volume: 0.8, pitch: 0.55 });
  sfx('whoosh', { volume: 0.7, pitch: 0.5 });
  G.events.emit('gadget:timestop', { active: true });
  return true;
}
function endTimeStop() {
  if (!TW.active) return;
  TW.active = false;
  TW.cool = TIMEWATCH.cooldown;
  if (TW.release) TW.release();
  TW.release = null;
  const post = G.renderer && G.renderer.post;
  if (post) {
    post.set('saturation', 1.04);
    post.set('tint', 0xffffff);
    post.set('radialBlur', 0);
  }
  sfx('whoosh', { volume: 0.6, pitch: 1.5 });
  G.events.emit('gadget:timestop', { active: false });
}
function tickTimeStop(realDt) {
  if (TW.active) {
    TW.t -= realDt;
    const post = G.renderer && G.renderer.post;
    if (post && TW.t > TIMEWATCH.duration - 0.4) post.set('radialBlur', 0.35 * ((TW.t - (TIMEWATCH.duration - 0.4)) / 0.4));
    if (TW.t <= 0) endTimeStop();
  } else if (TW.cool > 0) TW.cool = Math.max(0, TW.cool - realDt);
}

// ---- portal pair -----------------------------------------------------------------------------------------

const PT = { a: null, b: null, next: 0, used: 0, warps: 0 };
const PORTAL_COLORS = [0xff3d71, 0x2de2e6];

function makePortal(i) {
  const obj = portalModel(PORTAL_COLORS[i]);
  return { i, obj, pos: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), floor: false, t: 0 };
}

/** placePortal(player, hit?) → the placed portal | null (alternates A / B) */
export function placePortal(p, at) {
  if (!p) return null;
  let point = null;
  let normal = null;
  if (at && at.point) {
    point = at.point;
    normal = at.normal || UP;
  } else {
    const ph = G.physics;
    const hit = ph ? camAim(p, 90, ph.GROUPS.TERRAIN | ph.GROUPS.STATIC) : null;
    if (!hit) {
      notify('ポータルを置ける面がない', 'portal', 'bad');
      return null;
    }
    point = hit.point;
    normal = hit.normal || UP;
  }
  const slot = PT.next;
  PT.next ^= 1;
  const key = slot ? 'b' : 'a';
  if (!PT[key]) PT[key] = makePortal(slot);
  const pr = PT[key];
  pr.normal.set(normal.x, normal.y, normal.z).normalize();
  pr.floor = pr.normal.y > 0.6;
  pr.pos.set(point.x, point.y, point.z).addScaledVector(pr.normal, 0.06);
  if (!pr.floor) {
    const gy = G.world ? G.world.groundAt(pr.pos.x + pr.normal.x * 1.5, pr.pos.z + pr.normal.z * 1.5) : pr.pos.y - 1.5;
    if (pr.pos.y < gy + 1.55) pr.pos.y = gy + 1.55;
  }
  pr.obj.position.copy(pr.pos);
  pr.obj.quaternion.setFromUnitVectors(Z, pr.normal);
  if (!pr.floor) {
    // keep the oval upright on walls
    _w.set(pr.normal.x, 0, pr.normal.z).normalize();
    pr.obj.quaternion.setFromUnitVectors(Z, _w);
  }
  pr.obj.scale.setScalar(0.05);
  pr.t = 0;
  pr.placed = true;
  if (G.scene && !pr.obj.parent) G.scene.add(pr.obj);
  PT.used++;
  sfx('taser', { pos: pr.pos, volume: 0.5, pitch: slot ? 1.3 : 1.0 });
  if (G.particles) G.particles.emit('electric', pr.pos, { count: 10, normal: pr.normal });
  G.events.emit('gadget:portal', { slot, pos: pr.pos });
  return pr;
}

export function clearPortals() {
  for (const k of ['a', 'b']) {
    const pr = PT[k];
    if (pr && pr.obj.parent) pr.obj.parent.remove(pr.obj);
    if (pr) pr.placed = false;
  }
  PT.next = 0;
}

function portalExit(dst, out) {
  // where something leaves the destination portal (centre for the player capsule's feet)
  if (dst.floor) out.copy(dst.pos).addScaledVector(UP, 0.4);
  else {
    out.copy(dst.pos).addScaledVector(dst.normal, 1.4);
    const gy = G.world ? G.world.groundAt(out.x, out.z) : out.y - 1.5;
    out.y = Math.max(gy + 0.05, dst.pos.y - 1.4);
  }
  return out;
}

function live(pr) {
  return !!(pr && pr.placed);
}

function tickPortals(dt) {
  const A = PT.a;
  const B = PT.b;
  for (const pr of [A, B]) {
    if (!live(pr)) continue;
    pr.t += dt;
    const s = Math.min(1, pr.t * 4);
    pr.obj.scale.setScalar(s * (1 + Math.sin(pr.t * 3) * 0.02));
    pr.obj.userData.disc.rotation.z -= dt * 2.4;
  }
  if (!live(A) || !live(B)) return;
  const now = G.time.game;
  const p = G.player;
  for (const [src, dst] of [[A, B], [B, A]]) {
    if (p && p.alive && !p.vehicle && p.state !== 'drone' && !(p._gdPortalT > now)) {
      _v.set(p.pos.x, p.pos.y + (src.floor ? 0.2 : 1.0), p.pos.z);
      if (_v.distanceToSquared(src.pos) < (src.floor ? 1.3 : 1.1) ** 2) {
        const m = p.motion;
        const speed = Math.max(4, Math.hypot(m.vx || 0, m.vy || 0, m.vz || 0));
        portalExit(dst, _w);
        const yaw = dst.floor ? p.yaw : Math.atan2(dst.normal.x, dst.normal.z);
        p._gdPortalT = now + 1.2;
        p.teleport(_w.x, _w.y, _w.z, yaw);
        if (dst.floor) {
          m.vy = Math.min(18, speed * 0.8);
        } else {
          m.vx = dst.normal.x * speed * 0.6;
          m.vz = dst.normal.z * speed * 0.6;
        }
        if (G.cameraRig) G.cameraRig.yaw = yaw;
        warpFx(src, dst);
      }
    }
    // vehicles (incl. the player's)
    if (G.vehicles && G.vehicles.inRadius) {
      G.vehicles.inRadius(src.pos, 2.6, tmp);
      for (const v of tmp) {
        if (v._gdPortalT > now || !v.body) continue;
        v._gdPortalT = now + 1.5;
        const lv = v.body.linvel();
        const speed = Math.max(6, Math.hypot(lv.x, lv.y, lv.z));
        portalExit(dst, _w);
        const yaw = dst.floor ? v.yaw : Math.atan2(dst.normal.x, dst.normal.z);
        v.setTransform(_w.x, _w.y + (dst.floor ? 1 : 0.6), _w.z, yaw);
        _d.copy(dst.floor ? UP : dst.normal).multiplyScalar(speed);
        v.body.setLinvel(_d, true);
        warpFx(src, dst);
      }
      tmp.length = 0;
    }
    // people
    if (G.npcs && G.npcs.query) {
      G.npcs.query(src.pos, 1.4, tmp);
      for (const n of tmp) {
        if (n._gdPortalT > now || n.vehicle) continue;
        n._gdPortalT = now + 1.5;
        portalExit(dst, _w);
        if (n.place) n.place(_w.x, _w.y, _w.z, Math.atan2(dst.normal.x, dst.normal.z));
        warpFx(src, dst);
      }
      tmp.length = 0;
    }
  }
}
function warpFx(src, dst) {
  PT.warps++;
  sfx('whoosh', { pos: dst.pos, volume: 0.7, pitch: 1.6 });
  if (G.particles) {
    G.particles.emit('sparkle', src.pos, { count: 10 });
    G.particles.emit('sparkle', dst.pos, { count: 14 });
  }
  G.events.emit('gadget:warp', { from: src.i, to: dst.i });
}

// ---- magnet glove ---------------------------------------------------------------------------------------

const MAG = { on: false, t: 0, held: [], scanT: 0, glove: null, throws: 0 };

/** magnet(player) → 'on' | 'throw' */
export function magnet(p) {
  if (!p) return null;
  if (MAG.on) {
    throwHeld(p);
    return 'throw';
  }
  MAG.on = true;
  MAG.t = 0;
  MAG.scanT = 0;
  if (!MAG.glove) MAG.glove = magnetModel();
  if (p.character && p.character.attach) p.character.attach(MAG.glove, 'handR');
  sfx('taser', { pos: p.pos, volume: 0.6, pitch: 0.7 });
  G.events.emit('gadget:magnet', { active: true });
  return 'on';
}
function throwHeld(p) {
  MAG.on = false;
  const cam = G.camera;
  if (cam) cam.getWorldDirection(_d);
  else _d.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
  _d.y = Math.max(_d.y, 0.05) + 0.15;
  _d.normalize();
  for (const e of MAG.held) {
    const b = e.body;
    if (!b) continue;
    b.setLinvel({ x: _d.x * 34, y: _d.y * 34, z: _d.z * 34 }, true);
    MAG.throws++;
  }
  MAG.held.length = 0;
  if (MAG.glove && MAG.glove.parent) MAG.glove.parent.remove(MAG.glove);
  sfx('whoosh', { pos: p.pos, volume: 0.8, pitch: 0.8 });
  G.events.emit('gadget:magnet', { active: false });
}
export function magnetOff() {
  if (!MAG.on) return;
  MAG.on = false;
  MAG.held.length = 0;
  if (MAG.glove && MAG.glove.parent) MAG.glove.parent.remove(MAG.glove);
}
function tickMagnet(dt) {
  if (!MAG.on) return;
  const p = G.player;
  if (!p || !p.alive || p.vehicle) {
    magnetOff();
    return;
  }
  MAG.t += dt;
  if (MAG.t > 12) {
    throwHeld(p);
    return;
  }
  const cam = G.camera;
  if (cam) cam.getWorldDirection(_d);
  else _d.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
  _d.y = 0;
  _d.normalize();
  MAG.scanT -= dt;
  if (MAG.scanT <= 0 && MAG.held.length < 6) {
    MAG.scanT = 0.3;
    if (G.vehicles && G.vehicles.inRadius) {
      G.vehicles.inRadius(p.pos, 28, tmp);
      for (const v of tmp) {
        if (MAG.held.length >= 6) break;
        if (v === p.vehicle || !v.body || MAG.held.indexOf(v) >= 0 || (v.def && v.def.mass > 4200)) continue;
        _w.subVectors(v.pos, p.pos);
        _w.y = 0;
        const l = _w.length() || 1;
        if ((_w.x * _d.x + _w.z * _d.z) / l < 0.25) continue;
        MAG.held.push(v);
      }
      tmp.length = 0;
    }
    if (G.physics && G.physics.overlapSphere && MAG.held.length < 6) {
      G.physics.overlapSphere(p.pos, 22, (c, e) => {
        if (MAG.held.length >= 6 || !e || e.type !== 'prop' || !e.body || MAG.held.indexOf(e) >= 0) return;
        if (!e.body.isDynamic || !e.body.isDynamic()) return;
        _w.subVectors(e.pos || e.body.translation(), p.pos);
        _w.y = 0;
        const l = _w.length() || 1;
        if ((_w.x * _d.x + _w.z * _d.z) / l < 0.25) return;
        MAG.held.push(e);
      });
    }
  }
  for (let i = 0; i < MAG.held.length; i++) {
    const e = MAG.held[i];
    const b = e.body;
    if (!b || (e.alive === false && e.type !== 'vehicle')) continue;
    const side = (i % 3) - 1;
    const row = (i / 3) | 0;
    _w.set(p.pos.x + _d.x * (5 + row * 3) - _d.z * side * 3, p.pos.y + 2.6 + row * 1.5, p.pos.z + _d.z * (5 + row * 3) + _d.x * side * 3);
    const t = b.translation();
    let vx = (_w.x - t.x) * 2.6;
    let vy = (_w.y - t.y) * 2.6;
    let vz = (_w.z - t.z) * 2.6;
    const l = Math.hypot(vx, vy, vz);
    if (l > 22) {
      vx *= 22 / l;
      vy *= 22 / l;
      vz *= 22 / l;
    }
    b.setLinvel({ x: vx, y: vy, z: vz }, true);
    const av = b.angvel();
    b.setAngvel({ x: av.x * 0.9, y: av.y * 0.9, z: av.z * 0.9 }, true);
    if (G.particles && Math.random() < dt * 4) G.particles.emit('electric', t, { count: 2 });
  }
}

// ---- flashlight ----------------------------------------------------------------------------------------------

const FL = { light: null, target: null, on: false };
export function flashlight(p, on) {
  const want = on === undefined ? !FL.on : !!on;
  if (want === FL.on) return FL.on;
  FL.on = want;
  if (want) {
    if (!FL.light) {
      FL.light = new THREE.SpotLight(0xfff2d8, 40, 45, 0.42, 0.5, 1.6);
      FL.light.castShadow = false;
      FL.target = new THREE.Object3D();
      FL.target.position.set(0, -0.2, 6);
      FL.light.add(FL.target);
      FL.light.target = FL.target;
      FL.light.position.set(0.12, 0.05, 0.18);
    }
    if (p && p.character && p.character.attach) p.character.attach(FL.light, 'chest');
    sfx('ui_tap', { volume: 0.5 });
  } else if (FL.light && FL.light.parent) {
    FL.light.parent.remove(FL.light);
    sfx('ui_tap', { volume: 0.4, pitch: 0.8 });
  }
  return FL.on;
}

// ---- tick / state ----------------------------------------------------------------------------------------------

/** fixed-rate tools (portals, magnet) */
export function toolsFixed(dt) {
  tickPortals(dt);
  tickMagnet(dt);
}
/** per-frame tools (scanner, megaphone, boombox, time-stop) */
export function toolsUpdate(dt, realDt) {
  tickScan(realDt);
  tickMegaphone();
  tickBoombox(dt);
  tickTimeStop(realDt);
}

/** clears everything the tools placed (reset / new game) */
export function toolsReset() {
  clearScanMarkers();
  if (SC.ring) SC.ring.visible = false;
  SC.t = -1;
  SC.cool = 0;
  for (let i = BX.list.length - 1; i >= 0; i--) removeBoombox(BX.list[i]);
  for (const r of MG.list) restoreNpc(r.n);
  MG.list.length = 0;
  endTimeStop();
  TW.cool = 0;
  clearPortals();
  magnetOff();
  flashlight(G.player, false);
}

export function toolsStats() {
  return {
    scan: SC.last,
    scanCooldown: +Math.max(0, SC.cool).toFixed(2),
    megaphone: { uses: MG.uses, tracked: MG.list.length },
    boombox: { count: BX.list.length, placed: BX.placed, dancers: BX.list.reduce((a, b) => a + b.dancers.length, 0), radio: BX.near },
    timestop: { active: TW.active, left: +Math.max(0, TW.t).toFixed(2), cooldown: +TW.cool.toFixed(2), uses: TW.uses },
    portal: { a: live(PT.a), b: live(PT.b), warps: PT.warps, placed: PT.used },
    magnet: { on: MAG.on, held: MAG.held.length, throws: MAG.throws },
    flashlight: FL.on,
  };
}

export const boomboxes = BX.list;
