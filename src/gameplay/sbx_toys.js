// MUGEN CITY — sandbox toys (G.sandbox.toys, module `sandbox`).
//
// Placeable toys (each one entity `type: 'toy'` with interactions, tracked + capped, never saved):
//   cannon 人間大砲 (climb in → launched as a ragdoll, invincible while flying), fireworks 花火台
//   (18 s show), dancefloor ダンスフロア (HDR tiles, nearby people dance), soccer / carsoccer
//   (two goals + ball, score events; snaps to a nearby stadium), hoop バスケット (carry + throw
//   with aim assist), bowling ボウリング (10 giant pins, auto count + reset), dominoes バスのドミノ
//   (8 buses standing on end), crane 鉄球クレーン (rotating jib, 1.5 t ball on a cable).
// Tools (gadgets kind 'toy'): rope ロープ (two taps connect any two things / a thing and the
// world with a RAPIER rope joint, drawn as a sagging instanced cable), paint ペイント (vehicles,
// clothes, any surface), size ray サイズ光線 (×2 → ×½ → ×1), balloon 風船 (lifts the target),
// firework launcher 花火ランチャー.
//
//   toys.place(kind, {pos, yaw}) → toy | null      toys.remove(toy), toys.clear(), toys.list
//   toys.connect(a, b, {length, kind}) → rope | null (a / b: {entity?, point})   toys.ropes
//   toys.useTool(id, player) → bool                toys.stats()
// Events: toy:place {toy}, toy:remove {toy}, toy:rope {rope, connected}, toy:paint {entity, color},
//         toy:goal {toy, team, score}, toy:score {toy, points, total}, toy:bowling {toy, down, strike},
//         toy:cannon {toy}.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { fireworks, FW_COLORS, FW_STYLES } from './sbx_fireworks.js';
import {
  cannonModel, fireworksModel, danceFloorModel, goalModel, ballModel, hoopModel, pinModel, craneModel,
  wreckingBallModel, ropeMesh, toyMats, GOAL, HOOP, PIN, CRANE,
} from './sbx_toy_models.js';

export const TOY_DEFS = {
  cannon: { id: 'cannon', name: '人間大砲', icon: 'cannon', desc: '中に入ると空高く撃ち出される' },
  fireworks: { id: 'fireworks', name: '花火台', icon: 'firework', desc: '点火すると18秒の花火ショー' },
  dancefloor: { id: 'dancefloor', name: 'ダンスフロア', icon: 'dancefloor', desc: '光る床。近くの人が踊り出す' },
  soccer: { id: 'soccer', name: 'サッカー', icon: 'soccer', desc: 'ゴール2つとボール。スタジアムの近くならピッチに置く' },
  carsoccer: { id: 'carsoccer', name: 'カーサッカー', icon: 'car', desc: '車で押す巨大ボールと大きなゴール' },
  hoop: { id: 'hoop', name: 'バスケットゴール', icon: 'hoop', desc: 'ボールを持って投げるとアシスト付きでシュート' },
  bowling: { id: 'bowling', name: 'ボウリング', icon: 'bowling', desc: '巨大ピン10本。ボールを投げるか車で突っ込もう' },
  dominoes: { id: 'dominoes', name: 'バスのドミノ', icon: 'domino', desc: '立てたバス8台を順番に倒す' },
  crane: { id: 'crane', name: '鉄球クレーン', icon: 'crane', desc: '回る鉄球で何でも壊す' },
};
export const TOY_IDS = Object.keys(TOY_DEFS);
export const TOY_CAP = 8;
const PER_KIND = { dominoes: 1, crane: 2, soccer: 1, carsoccer: 1 };
const ROPE_MAX = 8;
const SEG = 12;
export const PAINT_COLORS = [
  [0xff3d71, 'ピンク'], [0x2de2e6, 'シアン'], [0xffd23f, 'イエロー'], [0x9b6bff, 'パープル'],
  [0x4ee38a, 'グリーン'], [0xff8a3d, 'オレンジ'], [0xf4f4f4, 'ホワイト'], [0x22242a, 'ブラック'],
];

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const _lin = { x: 0, y: 0, z: 0 };
const _pt = { x: 0, y: 0, z: 0 };
const _rot = { x: 0, y: 0, z: 0, w: 1 };
const castOpts = { groups: 0, excludeBody: null };
const downOpts = { groups: 0 };
const tmpNpcs = [];
const EMPTY = [];

function notify(text, ic, type) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { icon: ic || 'sparkle', type: type || 'info', duration: 2.2 });
}
function emit(name, data) {
  if (G.events) G.events.emit(name, data);
}
function R() {
  return G.physics && G.physics.RAPIER;
}
function groundAt(x, z) {
  return G.world && G.world.groundAt ? G.world.groundAt(x, z) : 0;
}
/** top surface (terrain or static geometry) under (x, z) near yHint */
function surfaceY(x, z, yHint) {
  const gy = groundAt(x, z);
  const ph = G.physics;
  if (!ph || !ph.raycast || !ph.GROUPS) return gy;
  const y0 = (Number.isFinite(yHint) ? Math.max(yHint, gy) : gy) + 6;
  _v3.set(x, y0, z);
  _d.set(0, -1, 0);
  downOpts.groups = ph.GROUPS.TERRAIN | ph.GROUPS.STATIC;
  const hit = ph.raycast(_v3, _d, 40, downOpts);
  return hit ? hit.point.y : gy;
}
function validBody(b) {
  try {
    return !!b && (typeof b.isValid !== 'function' || b.isValid());
  } catch (_) {
    return false;
  }
}
function bodyOf(e) {
  if (!e) return null;
  if (e.body && validBody(e.body)) return e.body;
  return null;
}
/** world position of a toy-local point (lx across, lz forward) */
function toWorld(t, lx, ly, lz, out) {
  const c = Math.cos(t.yaw);
  const s = Math.sin(t.yaw);
  out.set(t.pos.x + lx * c + lz * s, t.pos.y + ly, t.pos.z - lx * s + lz * c);
  return out;
}
function yawQuat(yaw, pitch, out) {
  _e.set(pitch || 0, yaw, 0, 'YXZ');
  _q2.setFromEuler(_e);
  out.x = _q2.x;
  out.y = _q2.y;
  out.z = _q2.z;
  out.w = _q2.w;
  return out;
}
function handPos(p, out) {
  const ch = p && p.character;
  try {
    const b = ch && ch.bone ? ch.bone('handR') : null;
    if (b) return b.getWorldPosition(out);
  } catch (_) {
    /* fall through */
  }
  return out.set(p.pos.x, p.pos.y + 1.3, p.pos.z);
}

// ---- toy entity ------------------------------------------------------------------------------------------

class Toy {
  constructor(kind, x, y, z, yaw) {
    this.type = 'toy';
    this.toy = kind;
    this.kind = 'toy_' + kind;
    this.name = TOY_DEFS[kind].name;
    this.pos = new THREE.Vector3(x, y, z);
    this.yaw = yaw || 0;
    this.radius = 3;
    this.alive = true;
    this.sandbox = true;
    this.dynamic = false;
    this.sbxToy = this;
    this.group = new THREE.Group();
    this.colliders = [];
    this.bodies = [];
    this.parts = []; // part entities (balls, pins) registered with G.entities
    this.ropes = [];
    this.vehicles = [];
    this.acts = EMPTY;
    this.t = 0;
    this.state = 'idle';
  }
  getInteractions() {
    return this.acts;
  }
}

/** a dynamic part (ball / pin / wrecking ball) that is its own entity */
class Part {
  constructor(toy, name, kind) {
    this.type = 'toy';
    this.part = true;
    this.kind = kind;
    this.name = name;
    this.pos = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.radius = 0.4;
    this.alive = true;
    this.sandbox = true;
    this.sbxToy = toy;
    this.body = null;
    this.obj = null;
    this.mass = 1;
    this.home = new THREE.Vector3();
  }
}

function addStatic(t, desc, lx, ly, lz, pitch, yawOff) {
  const ph = G.physics;
  toWorld(t, lx, ly, lz, _v);
  _pt.x = _v.x;
  _pt.y = _v.y;
  _pt.z = _v.z;
  const c = ph.addStatic(desc, { pos: _pt, rot: yawQuat(t.yaw + (yawOff || 0), pitch || 0, _rot), entity: t });
  t.colliders.push(c);
  return c;
}

function addPart(t, part, obj, colliders, opts) {
  const ph = G.physics;
  const o = opts || {};
  part.obj = obj;
  part.mass = o.mass || 1;
  part.radius = o.radius || 0.4;
  part.carryable = !!o.carryable;
  part.home.copy(o.pos);
  part.pos.copy(o.pos);
  part.body = ph.addBody({
    type: 'dynamic',
    pos: o.pos,
    rot: o.rot !== undefined ? o.rot : 0,
    colliders,
    mass: part.mass,
    linearDamping: o.linearDamping !== undefined ? o.linearDamping : 0.15,
    angularDamping: o.angularDamping !== undefined ? o.angularDamping : 0.3,
    ccd: !!o.ccd,
    entity: part,
  });
  obj.position.copy(o.pos);
  G.scene.add(obj);
  ph.bind(part.body, obj);
  G.entities.add(part);
  t.parts.push(part);
  return part;
}

function resetPart(part, pos, rotYaw) {
  const b = part.body;
  if (!validBody(b)) return;
  _pt.x = pos.x;
  _pt.y = pos.y;
  _pt.z = pos.z;
  b.setTranslation(_pt, true);
  b.setRotation(yawQuat(rotYaw || 0, 0, _rot), true);
  _lin.x = _lin.y = _lin.z = 0;
  b.setLinvel(_lin, true);
  b.setAngvel(_lin, true);
  part.pos.copy(pos);
}

function syncPart(part) {
  const b = part.body;
  if (!validBody(b)) return false;
  const t = b.translation();
  part.pos.set(t.x, t.y, t.z);
  const lv = b.linvel();
  part.velocity.set(lv.x, lv.y, lv.z);
  if (G.physics.keepInWorld) G.physics.keepInWorld(b);
  return true;
}

// ---- ropes -------------------------------------------------------------------------------------------------

const RP = { list: [], im: null, imCable: null, pending: null, marker: null, pendT: 0 };

function ropeMeshes() {
  if (!RP.im && G.scene) {
    RP.im = ropeMesh((ROPE_MAX + 2) * SEG, 'rope');
    RP.imCable = ropeMesh(4 * SEG, 'cable');
    G.scene.add(RP.im);
    G.scene.add(RP.imCable);
  }
  if (RP.im && !RP.im.parent && G.scene) {
    G.scene.add(RP.im);
    G.scene.add(RP.imCable);
  }
}

/** resolves a rope end target {entity?, point} → {body, ent, local, fixed} | null */
function ropeEnd(target) {
  const ph = G.physics;
  const e = target.entity || null;
  const pt = target.point;
  let body = null;
  if (e && e !== G.player) {
    if (e.type === 'vehicle' && e.setMode && e.mode !== 'physics' && !e.wrecked) {
      try {
        e.setMode('physics');
      } catch (_) {
        /* ignore */
      }
    }
    body = bodyOf(e);
  }
  if (body && body.isFixed && body.isFixed()) body = null;
  if (body) {
    const t = body.translation();
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w).invert();
    const local = new THREE.Vector3(pt.x - t.x, pt.y - t.y, pt.z - t.z).applyQuaternion(_q);
    return { body, ent: e, local, fixed: false };
  }
  // the world: a fixed anchor body at the point
  const fb = ph.addBody({ type: 'fixed', pos: { x: pt.x, y: pt.y, z: pt.z } });
  return { body: fb, ent: null, local: new THREE.Vector3(), fixed: true };
}

function endWorld(end, out) {
  const b = end.body;
  const t = b.translation();
  const r = b.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  out.copy(end.local).applyQuaternion(_q);
  out.x += t.x;
  out.y += t.y;
  out.z += t.z;
  return out;
}

function connect(a, b, opts) {
  const ph = G.physics;
  const RA = R();
  if (!ph || !ph.world || !RA || !a || !b || !a.point || !b.point) return null;
  const o = opts || {};
  let ea = null;
  let eb = null;
  try {
    ea = ropeEnd(a);
    eb = ropeEnd(b);
    if (!ea || !eb || ea.body === eb.body || (ea.fixed && eb.fixed && !o.internal)) {
      if (ea && ea.fixed) ph.remove(ea.body);
      if (eb && eb.fixed) ph.remove(eb.body);
      return null;
    }
    if (!o.internal) {
      let n = 0;
      for (const r of RP.list) if (!r.internal) n++;
      while (n >= ROPE_MAX) {
        const old = RP.list.find((r) => !r.internal);
        if (!old) break;
        removeRope(old);
        n--;
      }
    }
    endWorld(ea, _v);
    endWorld(eb, _v2);
    const dist = _v.distanceTo(_v2);
    const len = o.length > 0 ? o.length : Math.max(1.2, dist * 1.04 + 0.3);
    const data = RA.JointData.rope(len, { x: ea.local.x, y: ea.local.y, z: ea.local.z }, { x: eb.local.x, y: eb.local.y, z: eb.local.z });
    const joint = ph.world.createImpulseJoint(data, ea.body, eb.body, true);
    if (joint.setContactsEnabled) joint.setContactsEnabled(true);
    try {
      ea.body.wakeUp();
      eb.body.wakeUp();
    } catch (_) {
      /* fixed bodies */
    }
    const rope = { a: ea, b: eb, joint, len, kind: o.kind || 'rope', internal: !!o.internal, owner: o.owner || null, born: G.time.now };
    RP.list.push(rope);
    ropeMeshes();
    if (!o.internal) emit('toy:rope', { rope, connected: true });
    return rope;
  } catch (err) {
    reportError(err, 'sandbox', 'rope.connect');
    if (ea && ea.fixed) ph.remove(ea.body);
    if (eb && eb.fixed) ph.remove(eb.body);
    return null;
  }
}

function removeRope(r) {
  const i = RP.list.indexOf(r);
  if (i < 0) return false;
  RP.list.splice(i, 1);
  const ph = G.physics;
  try {
    if (r.joint && (typeof r.joint.isValid !== 'function' || r.joint.isValid())) ph.world.removeImpulseJoint(r.joint, true);
  } catch (_) {
    /* body already gone (joint removed with it) */
  }
  try {
    if (r.a.fixed && validBody(r.a.body)) ph.remove(r.a.body);
    if (r.b.fixed && validBody(r.b.body)) ph.remove(r.b.body);
  } catch (err) {
    reportError(err, 'sandbox', 'rope.remove');
  }
  if (!r.internal) emit('toy:rope', { rope: r, connected: false });
  return true;
}

function entGone(e) {
  if (!e) return false;
  if (e.alive === false && e.type !== 'npc' && e.type !== 'animal') return true;
  if (e.type === 'vehicle' && G.vehicles && G.vehicles.list.indexOf(e) < 0) return true;
  if (e.type === 'npc' && G.npcs && G.npcs.list && G.npcs.list.indexOf(e) < 0) return true;
  return false;
}

function ropeValid(r) {
  if (!validBody(r.a.body) || !validBody(r.b.body)) return false;
  if (r.joint && typeof r.joint.isValid === 'function' && !r.joint.isValid()) return false;
  if (entGone(r.a.ent) || entGone(r.b.ent)) return false;
  if (r.a.ent && r.a.ent.body !== r.a.body) return false;
  if (r.b.ent && r.b.ent.body !== r.b.body) return false;
  return true;
}

function drawRope(im, idx, a, b, len, radius) {
  const dist = a.distanceTo(b);
  const sag = dist < len ? Math.min(len * 0.5, Math.sqrt(len * len - dist * dist) * 0.5) : 0;
  let px = a.x;
  let py = a.y;
  let pz = a.z;
  for (let i = 1; i <= SEG; i++) {
    const t = i / SEG;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t);
    const z = a.z + (b.z - a.z) * t;
    _d.set(x - px, y - py, z - pz);
    const l = _d.length();
    if (l > 1e-5) _d.multiplyScalar(1 / l);
    else _d.set(0, 1, 0);
    _q.setFromUnitVectors(UP, _d);
    _v3.set((x + px) * 0.5, (y + py) * 0.5, (z + pz) * 0.5);
    _s.set(radius, l + radius, radius);
    _m.compose(_v3, _q, _s);
    im.setMatrixAt(idx++, _m);
    px = x;
    py = y;
    pz = z;
  }
  return idx;
}

function tickRopes(dt) {
  for (let i = RP.list.length - 1; i >= 0; i--) {
    const r = RP.list[i];
    if (!ropeValid(r)) removeRope(r);
  }
  if (RP.pending) {
    RP.pendT -= dt;
    const pe = RP.pending;
    if (RP.pendT <= 0 || (pe.ent && entGone(pe.ent)) || !G.player || G.player.state === 'vehicle' || (G.gadgets && G.gadgets.current !== 'rope')) cancelPending();
  }
  if (!RP.im) return;
  let n = 0;
  let nc = 0;
  for (const r of RP.list) {
    endWorld(r.a, _v);
    endWorld(r.b, _v2);
    if (r.kind === 'cable') {
      if (nc + SEG <= RP.imCable.instanceMatrix.count) nc = drawRope(RP.imCable, nc, _v, _v2, r.len, 0.06);
    } else if (n + SEG <= RP.im.instanceMatrix.count) n = drawRope(RP.im, n, _v, _v2, r.len, 0.04);
  }
  // preview rope from the pending anchor to the player's hand
  if (RP.pending && G.player && n + SEG <= RP.im.instanceMatrix.count) {
    const pe = RP.pending;
    if (pe.body && validBody(pe.body)) endWorld(pe, _v);
    else _v.copy(pe.point);
    handPos(G.player, _v2);
    n = drawRope(RP.im, n, _v, _v2, _v.distanceTo(_v2) * 1.05, 0.03);
    if (RP.marker) {
      RP.marker.position.copy(_v);
      RP.marker.visible = true;
      const s = 1 + 0.25 * Math.sin(G.time.now * 8);
      RP.marker.scale.setScalar(s);
    }
  } else if (RP.marker) RP.marker.visible = false;
  RP.im.count = n;
  RP.imCable.count = nc;
  RP.im.instanceMatrix.needsUpdate = true;
  RP.imCable.instanceMatrix.needsUpdate = true;
  RP.im.visible = n > 0;
  RP.imCable.visible = nc > 0;
}

function cancelPending() {
  RP.pending = null;
  if (RP.marker) RP.marker.visible = false;
}

// ---- tool aiming ---------------------------------------------------------------------------------------------

const AIM = { point: new THREE.Vector3(), normal: new THREE.Vector3(), entity: null, body: null, dist: 0, hit: false, dir: new THREE.Vector3() };

/** camera ray through the aim point → AIM (copied; physics hits are pooled) */
function aim(p, maxDist) {
  const cam = G.camera;
  const ph = G.physics;
  AIM.hit = false;
  AIM.entity = null;
  AIM.body = null;
  if (!cam || !ph || !ph.raycast || !ph.GROUPS) return AIM;
  cam.updateMatrixWorld();
  _v.setFromMatrixPosition(cam.matrixWorld);
  _d.set(0, 0.08, 0.5).unproject(cam).sub(_v).normalize();
  AIM.dir.copy(_d);
  const gp = ph.GROUPS;
  castOpts.groups = gp.TERRAIN | gp.STATIC | gp.VEHICLE | gp.PROP | gp.CHARACTER;
  castOpts.excludeBody = p && p.body ? p.body : null;
  if (p) {
    const toP = _v2.subVectors(p.pos, _v).dot(_d);
    if (toP > 0) _v.addScaledVector(_d, Math.max(0, toP - 0.5));
  }
  const hit = ph.raycast(_v, _d, maxDist || 80, castOpts);
  if (!hit) return AIM;
  AIM.hit = true;
  AIM.point.copy(hit.point);
  AIM.normal.copy(hit.normal);
  AIM.dist = hit.distance;
  AIM.entity = hit.entity || null;
  AIM.body = hit.body || null;
  // toy parts / pieces → the thing itself
  return AIM;
}

function beam(p, color) {
  if (!G.fx || !G.fx.tracer || !p) return;
  handPos(p, _v2);
  try {
    G.fx.tracer(_v2, AIM.point, { color });
  } catch (_) {
    /* optional */
  }
}

// ---- tools ---------------------------------------------------------------------------------------------------

export const TOOL_STATE = { paint: 0 };

function ropeTool(p) {
  const a = aim(p, 70);
  if (!a.hit) {
    notify('ロープを付ける物や場所を狙おう', 'rope');
    return false;
  }
  if (a.entity === G.player) return false;
  if (!RP.pending) {
    const ent = a.entity && a.entity !== G.player ? a.entity : null;
    let body = ent ? bodyOf(ent) : null;
    if (body && body.isFixed && body.isFixed()) body = null;
    let local = null;
    if (body) {
      const t = body.translation();
      const r = body.rotation();
      _q.set(r.x, r.y, r.z, r.w).invert();
      local = new THREE.Vector3(a.point.x - t.x, a.point.y - t.y, a.point.z - t.z).applyQuaternion(_q);
    }
    RP.pending = { ent, body, local, point: a.point.clone() };
    RP.pendT = 25;
    if (!RP.marker && G.scene) {
      RP.marker = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd23f }));
      G.scene.add(RP.marker);
    }
    ropeMeshes();
    notify('片側を固定 もう一方を選ぼう', 'rope');
    if (G.audio) G.audio.play('grapple', { pos: a.point, volume: 0.5, pitch: 1.4 });
    return true;
  }
  const pe = RP.pending;
  const A = { entity: pe.ent, point: pe.body && validBody(pe.body) ? endWorld(pe, new THREE.Vector3()) : pe.point };
  const B = { entity: a.entity && a.entity !== G.player ? a.entity : null, point: a.point.clone() };
  cancelPending();
  const r = connect(A, B, {});
  if (!r) {
    notify('つなげなかった(どちらかは動く物にしよう)', 'rope', 'bad');
    return false;
  }
  notify('ロープでつないだ!', 'rope', 'good');
  if (G.audio) G.audio.play('grapple', { pos: a.point, volume: 0.7, pitch: 0.9 });
  return true;
}

/** paintAt(entity|null, point, normal, hex?) → what was painted ('' for a bare surface) */
function paintAt(e, point, normal, hexIn) {
  const pc = PAINT_COLORS[TOOL_STATE.paint % PAINT_COLORS.length];
  const hex = Number.isFinite(hexIn) ? hexIn : pc[0];
  let what = '';
  try {
    if (e && e.type === 'vehicle' && e.model && e.model.setColor) {
      e.model.setColor(hex);
      e.sbxPaint = hex;
      what = e.def && e.def.name ? e.def.name : '車';
    } else if (e && (e.type === 'npc' || e === G.player) && e.character && e.character.setOutfit) {
      const ch = e.character;
      const ap = ch.getAppearance ? ch.getAppearance() : null;
      const top = ap && ap.outfit && ap.outfit.top ? ap.outfit.top : { type: 'tshirt' };
      ch.setOutfit({ top: Object.assign({}, top, { color: hex }) });
      e.sbxPaint = hex;
      what = e === G.player ? '自分の服' : '服';
      if (e.say && e !== G.player) e.say('ちょっと!?', { force: true, duration: 1.6 });
    }
    // splats only on things that stay put (decals do not follow moving bodies)
    const moving = e && (e.type === 'vehicle' || e.type === 'npc' || e.type === 'animal' || e === G.player || (e.body && e.body.isDynamic && e.body.isDynamic()));
    if (!moving && G.decals && G.decals.add && point && normal) G.decals.add('paint', point, normal, 1.3 + Math.random() * 0.9, { color: hex, exact: !!e });
    if (G.particles && point) G.particles.emit('paint', point, { count: 16, color: hex });
  } catch (err) {
    reportError(err, 'sandbox', 'paint');
  }
  if (G.audio && point) G.audio.play('splash', { pos: point, volume: 0.35, pitch: 1.8 });
  emit('toy:paint', { entity: e || null, color: hex });
  return what;
}

function paintTool(p) {
  const a = aim(p, 60);
  if (!a.hit) {
    notify('塗りたい物を狙おう', 'paint');
    return false;
  }
  const label = PAINT_COLORS[TOOL_STATE.paint % PAINT_COLORS.length][1];
  const what = paintAt(a.entity, a.point, a.normal);
  beam(p, PAINT_COLORS[TOOL_STATE.paint % PAINT_COLORS.length][0]);
  if (what) notify(what + 'を' + label + 'に塗った', 'paint');
  TOOL_STATE.paint = (TOOL_STATE.paint + 1) % PAINT_COLORS.length;
  return true;
}

function sizeTool(p) {
  const a = aim(p, 70);
  const e = a.hit ? a.entity : null;
  const sb = G.sandbox;
  if (!e || e === G.player || !sb || !sb.act || e.type === 'toy' || e.sbxToy) {
    notify('大きさを変えたい物や人を狙おう', 'sizeray');
    return false;
  }
  const cur = e.sandbox && e.piece ? e.scale || 1 : e.sbxScale || 1;
  let ok = false;
  if (cur < 0.75) ok = sb.act('huge', e);
  else if (cur < 1.5) ok = sb.act('huge', e);
  else ok = sb.act('tiny', e) && sb.act('tiny', e);
  beam(p, 0x9b6bff);
  if (ok) {
    if (G.particles) G.particles.emit('spark', a.point, { count: 14 });
    if (G.audio) G.audio.play('whoosh', { pos: a.point, volume: 0.6, pitch: 1.6 });
  }
  return ok;
}

function balloonTool(p) {
  const a = aim(p, 60);
  const e = a.hit ? a.entity : null;
  const sb = G.sandbox;
  if (!e || e === G.player || !sb || !sb.act || e.type === 'toy') {
    notify('浮かせたい物・人・車を狙おう', 'balloon');
    return false;
  }
  beam(p, 0xff3d71);
  const ok = sb.act('balloon', e);
  if (ok && G.audio) G.audio.play('bubble', { pos: a.point, volume: 0.7, pitch: 0.8 });
  return ok;
}

function fireworkTool(p) {
  const a = aim(p, 200);
  handPos(p, _v2);
  _v.copy(a.dir);
  if (_v.y < 0.25) _v.y = 0.25;
  _v.normalize();
  const dist = a.hit ? Math.max(8, Math.min(90, a.dist)) : 60;
  const ok = fireworks.launch(_v2, { dir: _v, speed: 46, fuse: Math.max(0.4, dist / 46) });
  if (!ok) notify('連発しすぎ! 少し待とう', 'firework');
  return ok;
}

export function useTool(id, p) {
  switch (id) {
    case 'rope':
      return ropeTool(p);
    case 'paintgun':
      return paintTool(p);
    case 'sizeray':
      return sizeTool(p);
    case 'balloongun':
      return balloonTool(p);
    case 'fwlauncher':
      return fireworkTool(p);
    default:
      return false;
  }
}

/** current paint colour [hex, label] */
export function paintColor() {
  return PAINT_COLORS[TOOL_STATE.paint % PAINT_COLORS.length];
}

// ---- builders --------------------------------------------------------------------------------------------------

const BUILD = {
  cannon(t) {
    const m = cannonModel();
    t.group.add(m.group);
    t.model = m;
    t.radius = 2.2;
    t.elev = 0.72;
    const RA = R();
    addStatic(t, RA.ColliderDesc.cuboid(0.6, 0.55, 1.2), 0, 0.55, -0.2);
    t.acts = [
      { id: 'cannon_in', label: '大砲に入る', icon: 'cannon', priority: 6, range: 3.2, action: (pl) => fireCannon(t, pl) },
      { id: 'cannon_aim', label: '角度を変える', icon: 'rotate_right', priority: 1, range: 3.2, action: () => cannonAngle(t) },
    ];
  },

  fireworks(t) {
    const m = fireworksModel();
    t.group.add(m.group);
    t.model = m;
    t.radius = 1.4;
    addStatic(t, R().ColliderDesc.cuboid(0.75, 0.35, 0.75), 0, 0.35, 0);
    t.shells = 0;
    t.next = 0;
    t.acts = [{ id: 'fw_fire', label: '点火する', icon: 'firework', priority: 6, range: 3, action: () => startShow(t) }];
  },

  dancefloor(t) {
    const m = danceFloorModel(6);
    t.group.add(m.group);
    t.model = m;
    t.radius = m.size * 0.75;
    t.dancers = [];
    t.on = true;
    t.danceT = 0;
    t.stimT = 0;
    const hs = m.size / 2 + 0.15;
    addStatic(t, R().ColliderDesc.cuboid(hs, 0.1, hs), 0, 0.08, 0);
    t.acts = [
      { id: 'df_dance', label: '踊る', icon: 'dance', priority: 4, range: hs + 1.5, action: (pl) => pl && pl.emote && pl.emote('dance') },
      { id: 'df_toggle', label: '音楽を止める', icon: 'music', priority: 1, range: hs + 1.5, action: () => danceToggle(t) },
    ];
  },

  soccer(t, big) {
    const s = big ? 2.4 : 1;
    t.scale = s;
    t.score = { A: 0, B: 0 };
    t.half = big ? 34 : 15;
    t.radius = t.half + 3;
    t.goals = [];
    const RA = R();
    for (const side of [1, -1]) {
      const gm = goalModel();
      gm.group.scale.setScalar(s);
      const lz = side * t.half;
      const gyaw = side > 0 ? Math.PI : 0;
      gm.group.position.set(0, 0, lz);
      gm.group.rotation.y = gyaw;
      t.group.add(gm.group);
      const g = { lz, yaw: t.yaw + gyaw, team: side > 0 ? 'B' : 'A', pos: new THREE.Vector3() };
      toWorld(t, 0, 0, lz, g.pos);
      t.goals.push(g);
      // colliders (goal-local → toy-local: rotate by gyaw)
      const w = GOAL.w * s;
      const h = GOAL.h * s;
      const d = GOAL.d * s;
      const cs = Math.cos(gyaw);
      const add = (desc, gx, gy, gz) => addStatic(t, desc, gx * cs + gz * Math.sin(gyaw), gy, lz - gx * Math.sin(gyaw) + gz * cs, 0, gyaw);
      add(RA.ColliderDesc.cylinder(h / 2, 0.07 * s).setRestitution(0.5), -w / 2, h / 2, 0);
      add(RA.ColliderDesc.cylinder(h / 2, 0.07 * s).setRestitution(0.5), w / 2, h / 2, 0);
      add(RA.ColliderDesc.cuboid(w / 2, 0.07 * s, 0.07 * s).setRestitution(0.5), 0, h, 0);
      add(RA.ColliderDesc.cuboid(w / 2, h * 0.42, 0.06).setRestitution(0.05), 0, h * 0.42, -d);
      add(RA.ColliderDesc.cuboid(0.06, h * 0.42, d / 2).setRestitution(0.05), -w / 2, h * 0.42, -d / 2);
      add(RA.ColliderDesc.cuboid(0.06, h * 0.42, d / 2).setRestitution(0.05), w / 2, h * 0.42, -d / 2);
    }
    // ball
    const r = big ? 1.25 : 0.3;
    const ball = new Part(t, big ? '巨大サッカーボール' : 'サッカーボール', 'toy_ball');
    const obj = ballModel('soccer');
    obj.scale.setScalar(r / 0.3);
    toWorld(t, 0, r + 0.6, 0, _v);
    addPart(t, ball, obj, [RA.ColliderDesc.ball(r).setRestitution(0.62).setFriction(0.7)], { pos: _v, mass: big ? 60 : 0.45, radius: r, ccd: true, linearDamping: big ? 0.25 : 0.35, angularDamping: 0.5 });
    ball.ballR = r;
    if (!big) {
      ball.acts = [{ id: 'kick', label: 'シュート', icon: 'soccer', priority: 6, range: 2.4, action: (pl) => kickBall(t, ball, pl) }];
      ball.getInteractions = () => ball.acts;
    }
    t.ball = ball;
    t.cool = 0;
    t.resetT = 0;
    t.acts = [{ id: 'ball_reset', label: 'ボールを戻す', icon: 'undo', priority: 1, range: 4, action: () => resetBall(t) }];
  },

  hoop(t) {
    const m = hoopModel();
    t.group.add(m.group);
    t.model = m;
    t.radius = 1.6;
    t.total = 0;
    const RA = R();
    addStatic(t, RA.ColliderDesc.cylinder(1.75, 0.1), 0, 1.75, -0.5);
    addStatic(t, RA.ColliderDesc.cuboid(0.55, 0.12, 0.7), 0, 0.12, -0.5);
    addStatic(t, RA.ColliderDesc.cuboid(0.9, 0.525, 0.03).setRestitution(0.6), 0, HOOP.rimY + 0.38, HOOP.boardZ);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      addStatic(t, RA.ColliderDesc.ball(0.025).setRestitution(0.45), Math.sin(a) * HOOP.rimR, HOOP.rimY, HOOP.rimZ + Math.cos(a) * HOOP.rimR);
    }
    toWorld(t, 0, HOOP.rimY, HOOP.rimZ, (t.rim = new THREE.Vector3()));
    const ball = new Part(t, 'バスケットボール', 'toy_ball');
    toWorld(t, 0.6, 0.6, 2.6, _v);
    addPart(t, ball, ballModel('basket'), [RA.ColliderDesc.ball(0.16).setRestitution(0.78).setFriction(0.8)], { pos: _v, mass: 0.6, radius: 0.16, ccd: true, carryable: true, linearDamping: 0, angularDamping: 0.2 });
    ball.onThrow = (pl, vel) => hoopAssist(t, ball, pl, vel);
    ball.prevY = 0;
    t.ball = ball;
    t.acts = [{ id: 'ball_reset', label: 'ボールを戻す', icon: 'undo', priority: 1, range: 4, action: () => resetBall(t) }];
  },

  bowling(t) {
    const RA = R();
    const M = toyMats();
    t.radius = 4;
    // lane: 3.6 × 17 m polished plank with arrows
    const lane = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.1, 17), M.lane);
    lane.position.set(0, 0.05, 7.5);
    lane.receiveShadow = true;
    t.group.add(lane);
    const stripes = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.11, 17), M.red);
    for (const sx of [-1.74, 1.74]) {
      const s2 = stripes.clone();
      s2.position.set(sx, 0.055, 7.5);
      t.group.add(s2);
    }
    addStatic(t, RA.ColliderDesc.cuboid(1.8, 0.05, 8.5).setFriction(0.35), 0, 0.05, 7.5);
    t.pins = [];
    t.pinHome = [];
    const S = 0.95;
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i <= row; i++) {
        const lx = (i - row / 2) * S;
        const lz = 13 + row * S * 0.866;
        t.pinHome.push([lx, lz]);
      }
    }
    for (let k = 0; k < 10; k++) {
      const pin = new Part(t, 'ボウリングピン', 'toy_pin');
      toWorld(t, t.pinHome[k][0], 0.1 + PIN.h / 2 + 0.01, t.pinHome[k][1], _v);
      addPart(t, pin, pinModel(), [RA.ColliderDesc.cylinder(PIN.h * 0.46, 0.17).setFriction(0.45).setRestitution(0.25)], { pos: _v, rot: t.yaw, mass: 3.5, radius: 0.6, linearDamping: 0.1, angularDamping: 0.2 });
      t.pins.push(pin);
    }
    const ball = new Part(t, 'ボウリングの球', 'toy_ball');
    toWorld(t, 0, 0.1 + 0.33, 1.2, _v);
    addPart(t, ball, ballModel('bowl'), [RA.ColliderDesc.ball(0.32).setFriction(0.3).setRestitution(0.1)], { pos: _v, mass: 9, radius: 0.32, ccd: true, carryable: true, linearDamping: 0.02, angularDamping: 0.05 });
    ball.onThrow = (pl, vel) => bowlAssist(t, ball, pl, vel);
    t.ball = ball;
    t.state = 'ready';
    t.roundT = 0;
    t.acts = [{ id: 'pins_reset', label: 'ピンを並べ直す', icon: 'undo', priority: 2, range: 5, action: () => resetPins(t) }];
  },

  dominoes(t) {
    t.radius = 6;
    t.state = 'setup';
    t.t = 0;
    const sb = G.sandbox;
    if (!sb || !sb.spawn) return;
    const n = 8;
    for (let i = 0; i < n; i++) {
      toWorld(t, 0, 0, 2 + i * 6.2, _v);
      const v = sb.spawn('vehicle', 'bus', { pos: { x: _v.x, y: NaN, z: _v.z }, yaw: t.yaw });
      if (!v) continue;
      t.vehicles.push(v);
      v.sbxDomino = t;
    }
    t.acts = [{ id: 'domino_push', label: '最初のバスを押す', icon: 'domino', priority: 5, range: 8, action: () => pushDomino(t) }];
  },

  crane(t) {
    const RA = R();
    const m = craneModel();
    t.group.add(m.group);
    t.model = m;
    t.radius = 3;
    t.spin = true;
    t.angle = 0;
    t.speed = 0.42;
    addStatic(t, RA.ColliderDesc.cuboid(0.8, CRANE.h / 2, 0.8), 0, CRANE.h / 2, 0);
    addStatic(t, RA.ColliderDesc.cuboid(1.6, 0.4, 1.6), 0, 0.4, 0);
    toWorld(t, 0, m.tip.y, m.tip.z, _v);
    t.anchor = G.physics.addBody({ type: 'kinematic', pos: { x: _v.x, y: _v.y, z: _v.z } });
    t.bodies.push(t.anchor);
    const ball = new Part(t, '鉄球', 'toy_wball');
    const len = m.tip.y - CRANE.ballR - 0.9;
    toWorld(t, 3, m.tip.y - len + 0.6, m.tip.z, _v2);
    addPart(t, ball, wreckingBallModel(), [RA.ColliderDesc.ball(CRANE.ballR).setRestitution(0.15).setFriction(0.6)], { pos: _v2, mass: 1500, radius: CRANE.ballR, ccd: true, linearDamping: 0.02, angularDamping: 0.3 });
    t.ball = ball;
    t.cable = connect({ entity: null, point: _v.clone() }, { entity: ball, point: _v2.clone().add(_v3.set(0, CRANE.ballR + 0.2, 0)) }, { length: len, kind: 'cable', internal: true, owner: t });
    // connect() made its own fixed anchor for the world end: swap it for the kinematic one
    if (t.cable && t.cable.a.fixed) {
      try {
        G.physics.world.removeImpulseJoint(t.cable.joint, true);
        G.physics.remove(t.cable.a.body);
        t.cable.a = { body: t.anchor, ent: null, local: new THREE.Vector3(), fixed: false };
        const data = RA.JointData.rope(len, { x: 0, y: 0, z: 0 }, { x: t.cable.b.local.x, y: t.cable.b.local.y, z: t.cable.b.local.z });
        t.cable.joint = G.physics.world.createImpulseJoint(data, t.anchor, ball.body, true);
      } catch (err) {
        reportError(err, 'sandbox', 'crane.cable');
      }
    }
    t.acts = [
      { id: 'crane_spin', label: '回転を止める', icon: 'crane', priority: 3, range: 5, action: () => craneToggle(t) },
      { id: 'crane_swing', label: '鉄球を振る', icon: 'launch', priority: 2, range: 5, action: () => craneSwing(t) },
    ];
  },
};
BUILD.carsoccer = (t) => BUILD.soccer(t, true);

// ---- toy behaviours ----------------------------------------------------------------------------------------------

function fireCannon(t, pl) {
  const p = pl || G.player;
  if (!p || t.state !== 'idle' || p.state !== 'foot' || p.carrying) return false;
  t.state = 'loading';
  t.t = 0;
  t.who = p;
  try {
    if (p.setControlEnabled) p.setControlEnabled(false);
    if (p.character && p.character.setVisible) p.character.setVisible(false);
  } catch (_) {
    /* ignore */
  }
  if (G.audio) G.audio.play('door_close', { pos: t.pos, volume: 0.6, pitch: 0.7 });
  notify('3… 2… 1…', 'cannon');
  return true;
}

function cannonDir(t, out) {
  const e = t.elev;
  out.set(Math.sin(t.yaw) * Math.cos(e), Math.sin(e), Math.cos(t.yaw) * Math.cos(e));
  return out;
}

function cannonAngle(t) {
  const steps = [0.45, 0.72, 1.0];
  const i = steps.indexOf(t.elev);
  t.elev = steps[(i + 1) % steps.length];
  t.model.pivot.rotation.x = Math.PI / 2 - t.elev;
  notify('角度 ' + Math.round((t.elev * 180) / Math.PI) + '°', 'cannon');
  return true;
}

function tickCannon(t, dt) {
  t.model.pivot.rotation.x += (Math.PI / 2 - t.elev - t.model.pivot.rotation.x) * Math.min(1, dt * 6);
  if (t.state === 'loading') {
    t.t += dt;
    t.model.muzzle.getWorldPosition(_v);
    if (G.particles && Math.random() < dt * 20) G.particles.emit('spark', _v, { count: 2 });
    t.model.pivot.position.z = 0.2 + Math.sin(t.t * 40) * 0.015;
    if (t.t >= 1.1) loadNow(t);
  } else if (t.state === 'launch') {
    fireNow(t);
  } else if (t.state === 'cool') {
    t.t += dt;
    const k = Math.max(0, 1 - t.t * 3);
    t.model.pivot.position.z = 0.2 - 0.35 * k;
    if (t.t > 1.5) {
      t.state = 'idle';
      t.model.pivot.position.z = 0.2;
    }
  }
}

/** end of the countdown: the player pops out at the muzzle (visible again), launched next frame */
function loadNow(t) {
  const p = t.who;
  t.state = 'launch';
  t.model.muzzle.getWorldPosition(_v);
  cannonDir(t, _d);
  try {
    if (p) {
      if (p.character && p.character.setVisible) p.character.setVisible(true);
      if (p.setControlEnabled) p.setControlEnabled(true);
      _v2.copy(_v).addScaledVector(_d, 0.7);
      if (p.teleport) p.teleport(_v2.x, _v2.y - 0.9, _v2.z, t.yaw);
      if (p.setInvincible) p.setInvincible(true);
      FLY.until = G.time.now + 7;
      FLY.player = p;
    }
  } catch (err) {
    reportError(err, 'sandbox', 'cannon.load');
  }
}

function fireNow(t) {
  const p = t.who;
  t.state = 'cool';
  t.t = 0;
  t.who = null;
  t.model.muzzle.getWorldPosition(_v);
  cannonDir(t, _d);
  try {
    if (p && p.ragdoll) {
      const sp = t.power || 36;
      p.ragdoll({ impulse: { x: _d.x * sp, y: _d.y * sp, z: _d.z * sp }, duration: 3.5, force: true });
    }
  } catch (err) {
    reportError(err, 'sandbox', 'cannon.fire');
  }
  if (G.particles) {
    G.particles.emit('smoke', _v, { count: 18, scale: 1.6 });
    G.particles.emit('confetti', _v, { count: 60 });
  }
  if (G.fx) {
    if (G.fx.shake) G.fx.shake(0.45, t.pos);
    if (G.fx.lightFlash) G.fx.lightFlash(_v, 0xffc070, 600, 0.25, { distance: 25 });
  }
  if (G.audio) G.audio.play('explosion', { pos: _v, volume: 0.8, pitch: 1.25 });
  emit('toy:cannon', { toy: t });
}

const FLY = { until: 0, player: null };
function tickFly() {
  if (!FLY.player || G.time.now < FLY.until) return;
  const p = FLY.player;
  FLY.player = null;
  try {
    const keep = !!(G.sandbox && G.sandbox.cheats && G.sandbox.cheats.invincible);
    if (p.setInvincible) p.setInvincible(keep);
  } catch (_) {
    /* ignore */
  }
}

function startShow(t) {
  if (t.state === 'show') return false;
  t.state = 'show';
  t.shells = 24;
  t.next = 0.4;
  t.t = 0;
  if (G.audio) G.audio.play('ui_open', { pos: t.pos, volume: 0.4 });
  notify('花火ショー開始!', 'firework', 'good');
  return true;
}

function tickFireworks(t, dt) {
  if (t.state !== 'show') return;
  t.t += dt;
  t.next -= dt;
  const finale = t.shells <= 6;
  if (t.next <= 0 && t.shells > 0) {
    const tubes = t.model.tubes;
    const k = (Math.random() * tubes.length) | 0;
    _v.copy(tubes[k]);
    t.model.group.localToWorld(_v);
    _d.set((Math.random() - 0.5) * 0.35, 1, (Math.random() - 0.5) * 0.35);
    const style = finale ? (Math.random() < 0.5 ? 'peony' : 'chrys') : FW_STYLES[(Math.random() * FW_STYLES.length) | 0];
    if (fireworks.launch(_v, { dir: _d, speed: 36 + Math.random() * 10, style, fuse: 1.6 + Math.random() * 0.5 })) t.shells--;
    t.next = finale ? 0.18 : 0.55 + Math.random() * 0.4;
    if (G.particles) G.particles.emit('spark', _v, { count: 4 });
  }
  if (t.shells <= 0 && t.next < -3) t.state = 'idle';
}

function danceToggle(t) {
  t.on = !t.on;
  t.acts[1].label = t.on ? '音楽を止める' : '音楽を流す';
  if (!t.on) releaseDancers(t);
  return true;
}

function releaseDancers(t) {
  for (const n of t.dancers) {
    try {
      if (n && n.alive && n.setBehavior) n.setBehavior('wander');
    } catch (_) {
      /* ignore */
    }
  }
  t.dancers.length = 0;
}

function tickDance(t, dt) {
  const m = t.model;
  const N = m.n;
  const now = G.time.now;
  const beat = (now * 124) / 60;
  const ph = beat - Math.floor(beat);
  const pulse = t.on ? Math.pow(1 - ph, 2) : 0;
  const mode = Math.floor(now / 8) % 4;
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < N; k++) {
      let h = 0;
      let v = 0.25;
      if (t.on) {
        const cx = i - (N - 1) / 2;
        const cz = k - (N - 1) / 2;
        if (mode === 0) {
          h = ((i + k + Math.floor(beat)) % 4) / 4;
          v = (i + k + Math.floor(beat)) % 2 ? 0.5 : 1.6 + pulse;
        } else if (mode === 1) {
          const w = Math.sin(cx * 0.9 - now * 4) * 0.5 + 0.5;
          h = 0.55 + w * 0.35;
          v = 0.4 + w * 1.8;
        } else if (mode === 2) {
          const r = Math.sqrt(cx * cx + cz * cz);
          const w = Math.sin(r * 1.6 - beat * Math.PI) * 0.5 + 0.5;
          h = (r * 0.12 + now * 0.05) % 1;
          v = 0.3 + w * 1.9;
        } else {
          const s = Math.sin(i * 12.9898 + k * 78.233 + Math.floor(beat) * 3.1) * 43758.5453;
          const rr = s - Math.floor(s);
          h = rr;
          v = rr > 0.55 ? 1.9 + pulse : 0.25;
        }
      }
      _c.setHSL(h % 1, 0.95, 0.5);
      _c.multiplyScalar(v);
      m.tiles.setColorAt(i * N + k, _c);
    }
  }
  if (m.tiles.instanceColor) m.tiles.instanceColor.needsUpdate = true;
  m.ball.rotation.y += dt * 1.2;
  if (!t.on) return;
  t.stimT -= dt;
  if (t.stimT <= 0) {
    t.stimT = 2;
    if (G.npcs && G.npcs.emit) G.npcs.emit('music', t.pos, 26, 0.8, t);
  }
  t.danceT -= dt;
  if (t.danceT <= 0 && G.npcs && G.npcs.query) {
    t.danceT = 1.5;
    for (let i = t.dancers.length - 1; i >= 0; i--) {
      const n = t.dancers[i];
      if (!n || !n.alive || n.pos.distanceTo(t.pos) > 22 || (G.npcs.list && G.npcs.list.indexOf(n) < 0)) t.dancers.splice(i, 1);
    }
    G.npcs.query(t.pos, 13, tmpNpcs, (n) => n.alive && !n.vehicle && !n.hired && n.behavior !== 'flee' && n.behavior !== 'fight');
    for (const n of tmpNpcs) {
      if (t.dancers.length >= 10) break;
      if (t.dancers.indexOf(n) >= 0) continue;
      try {
        n.setBehavior('scripted', { react: true });
        if (n.setAnim) n.setAnim('dance' + (1 + (t.dancers.length % 3)), 0.4);
        n.yaw = Math.atan2(t.pos.x - n.pos.x, t.pos.z - n.pos.z);
        t.dancers.push(n);
      } catch (_) {
        /* ignore */
      }
    }
    tmpNpcs.length = 0;
  }
}

function resetBall(t) {
  const b = t.ball;
  if (!b) return false;
  if (G.player && G.player.carrying === b && G.interaction && G.interaction.drop) G.interaction.drop();
  if (t.toy === 'hoop') toWorld(t, 0.6, 0.6, 2.6, _v);
  else if (t.toy === 'bowling') toWorld(t, 0, 0.45, 1.2, _v);
  else toWorld(t, 0, (b.ballR || 0.3) + 0.8, 0, _v);
  resetPart(b, _v, t.yaw);
  return true;
}

function kickBall(t, ball, pl) {
  const p = pl || G.player;
  if (!p || !validBody(ball.body)) return false;
  // aim at the goal the player faces most
  const fx = Math.sin(p.yaw);
  const fz = Math.cos(p.yaw);
  let best = null;
  let bd = 0.25;
  for (const g of t.goals) {
    _d.set(g.pos.x - ball.pos.x, 0, g.pos.z - ball.pos.z).normalize();
    const dd = _d.x * fx + _d.z * fz;
    if (dd > bd) {
      bd = dd;
      best = g;
    }
  }
  if (best) {
    _d.set(best.pos.x - ball.pos.x + (Math.random() - 0.5) * GOAL.w * 0.6, 0, best.pos.z - ball.pos.z).normalize();
  } else _d.set(fx, 0, fz);
  const sp = 17 + Math.random() * 3;
  _lin.x = _d.x * sp;
  _lin.y = 3 + Math.random() * 3;
  _lin.z = _d.z * sp;
  ball.body.setLinvel(_lin, true);
  if (p.character && p.character.playOneShot) p.character.playOneShot('kick', { duration: 0.5 });
  if (G.audio) G.audio.play('punch', { pos: ball.pos, volume: 0.6, pitch: 0.7 });
  t.cool = 0.4;
  return true;
}

function tickSoccer(t, dt) {
  const ball = t.ball;
  if (!ball || !syncPart(ball)) return;
  const r = ball.ballR;
  t.cool -= dt;
  // dribble: walking into the ball nudges it ahead
  const p = G.player;
  if (p && p.state === 'foot' && t.cool <= 0 && t.scale === 1 && !p.carrying) {
    const dx = ball.pos.x - p.pos.x;
    const dz = ball.pos.z - p.pos.z;
    const dh = Math.sqrt(dx * dx + dz * dz);
    const vy = ball.pos.y - p.pos.y;
    const sp = Math.hypot(p.velocity.x, p.velocity.z);
    if (dh < 0.75 && vy < 1 && sp > 1) {
      const lv = ball.body.linvel();
      _lin.x = p.velocity.x * 1.35 + (dx / dh) * 0.8;
      _lin.y = lv.y;
      _lin.z = p.velocity.z * 1.35 + (dz / dh) * 0.8;
      ball.body.setLinvel(_lin, true);
      t.cool = 0.22;
    }
  }
  if (t.resetT > 0) {
    t.resetT -= dt;
    if (t.resetT <= 0) resetBall(t);
    return;
  }
  // goal detection (ball fully behind the goal line, between the posts)
  const s = t.scale;
  for (const g of t.goals) {
    const dx = ball.pos.x - g.pos.x;
    const dz = ball.pos.z - g.pos.z;
    const c = Math.cos(g.yaw);
    const sn = Math.sin(g.yaw);
    const lx = dx * c - dz * sn;
    const lz = dx * sn + dz * c;
    const ly = ball.pos.y - g.pos.y;
    if (Math.abs(lx) < (GOAL.w * s) / 2 && ly < GOAL.h * s && lz < -r && lz > -GOAL.d * s - 1) {
      const team = g.team === 'A' ? 'B' : 'A';
      t.score[team]++;
      t.resetT = 2.6;
      emit('toy:goal', { toy: t, team, score: { A: t.score.A, B: t.score.B } });
      if (G.ui && G.ui.banner) G.ui.banner('ゴール!', 'A ' + t.score.A + ' - ' + t.score.B + ' B', { style: 'pass', duration: 2.2 });
      if (G.particles) G.particles.emit('confetti', _v.set(g.pos.x, g.pos.y + GOAL.h * s, g.pos.z), { count: 80 });
      fireworks.launch(_v.set(g.pos.x, g.pos.y + 0.5, g.pos.z), { speed: 26, fuse: 1.1, style: 'peony', color: team === 'A' ? 0xff3d71 : 0x2de2e6 });
      if (G.audio) G.audio.play('voice_m_cheer', { pos: g.pos, volume: 0.8 });
      break;
    }
  }
  // out of play → back to the centre
  const dc = Math.hypot(ball.pos.x - t.pos.x, ball.pos.z - t.pos.z);
  if (dc > t.half * 3.5 + 20 || ball.pos.y < t.pos.y - 25) resetBall(t);
}

function hoopAssist(t, ball, pl, vel) {
  const b = ball.body;
  if (!validBody(b)) return;
  syncPart(ball);
  const rim = t.rim;
  const dx = rim.x - ball.pos.x;
  const dz = rim.z - ball.pos.z;
  const d = Math.hypot(dx, dz);
  const vl = Math.hypot(vel.x, vel.z) || 1;
  const facing = (vel.x * dx + vel.z * dz) / (vl * (d || 1));
  ball.shotDist = d;
  if (d > 14 || facing < 0.55) return;
  const g = -(CONFIG.GRAVITY || -9.81) * (G.physics.gravityScale || 1);
  // a high arc so the ball drops in steeply over the front rim
  const T = Math.max(0.85, Math.min(1.6, 0.8 + d * 0.055));
  const err = Math.min(0.3, d * 0.016);
  const tx = rim.x + (Math.random() - 0.5) * err + (dx / (d || 1)) * 0.03;
  const tz = rim.z + (Math.random() - 0.5) * err + (dz / (d || 1)) * 0.03;
  const ty = rim.y + 0.06;
  _lin.x = (tx - ball.pos.x) / T;
  _lin.z = (tz - ball.pos.z) / T;
  _lin.y = (ty - ball.pos.y) / T + 0.5 * g * T;
  b.setLinvel(_lin, true);
  // backspin about the axis across the flight path
  const l = Math.hypot(_lin.x, _lin.z) || 1;
  _lin.y = 0;
  const ax = -_lin.z / l;
  const az = _lin.x / l;
  _lin.x = ax * -6;
  _lin.z = az * -6;
  b.setAngvel(_lin, true);
}

function tickHoop(t) {
  const ball = t.ball;
  if (!ball || !syncPart(ball)) return;
  const rim = t.rim;
  const y = ball.pos.y;
  if (ball.prevY > rim.y && y <= rim.y && ball.velocity.y < 0) {
    const h = Math.hypot(ball.pos.x - rim.x, ball.pos.z - rim.z);
    if (h < HOOP.rimR - 0.04) {
      const pts = (ball.shotDist || 0) > 6.75 ? 3 : 2;
      t.total += pts;
      emit('toy:score', { toy: t, points: pts, total: t.total });
      notify('ナイスシュート! +' + pts + '(合計 ' + t.total + ')', 'hoop', 'good');
      if (G.particles) G.particles.emit('confetti', rim, { count: 30 });
      if (G.audio) G.audio.play('bell', { pos: rim, volume: 0.5, pitch: 1.3 });
      ball.shotDist = 0;
    }
  }
  ball.prevY = y;
  if (Math.hypot(ball.pos.x - t.pos.x, ball.pos.z - t.pos.z) > 45 || y < t.pos.y - 20) resetBall(t);
}

function bowlAssist(t, ball, pl, vel) {
  const b = ball.body;
  if (!validBody(b)) return;
  const sp = Math.max(11, Math.hypot(vel.x, vel.z) * 1.1);
  let dx = vel.x;
  let dz = vel.z;
  const l = Math.hypot(dx, dz) || 1;
  dx /= l;
  dz /= l;
  // gentle pull towards the head pin when roughly on target
  toWorld(t, 0, 0, 13, _v);
  syncPart(ball);
  _d.set(_v.x - ball.pos.x, 0, _v.z - ball.pos.z).normalize();
  if (dx * _d.x + dz * _d.z > 0.85) {
    dx = dx * 0.6 + _d.x * 0.4;
    dz = dz * 0.6 + _d.z * 0.4;
  }
  _pt.x = ball.pos.x;
  _pt.y = Math.max(ball.pos.y - 0.6, t.pos.y + 0.45);
  _pt.z = ball.pos.z;
  b.setTranslation(_pt, true);
  _lin.x = dx * sp;
  _lin.y = 0;
  _lin.z = dz * sp;
  b.setLinvel(_lin, true);
  t.state = 'rolling';
  t.roundT = 0;
}

function pinDown(t, k) {
  const pin = t.pins[k];
  const b = pin.body;
  if (!validBody(b)) return true;
  const r = b.rotation();
  const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
  toWorld(t, t.pinHome[k][0], 0, t.pinHome[k][1], _v);
  const moved = Math.hypot(pin.pos.x - _v.x, pin.pos.z - _v.z);
  return upY < 0.7 || moved > 0.7 || pin.pos.y < t.pos.y - 0.5;
}

function resetPins(t) {
  for (let k = 0; k < t.pins.length; k++) {
    toWorld(t, t.pinHome[k][0], 0.1 + PIN.h / 2 + 0.01, t.pinHome[k][1], _v);
    resetPart(t.pins[k], _v, t.yaw);
  }
  resetBall(t);
  t.state = 'ready';
  t.roundT = 0;
  return true;
}

function tickBowling(t, dt) {
  for (const pin of t.pins) syncPart(pin);
  syncPart(t.ball);
  if (t.state === 'ready') {
    // anything knocking the pins (cars, kicks) starts a round too
    for (let k = 0; k < t.pins.length; k++) {
      if (t.pins[k].velocity.lengthSq() > 1.2) {
        t.state = 'rolling';
        t.roundT = 0;
        break;
      }
    }
    return;
  }
  t.roundT += dt;
  if (t.state === 'rolling') {
    let still = t.roundT > 2.5;
    if (still) for (const pin of t.pins) if (pin.velocity.lengthSq() > 0.05) still = false;
    if (still || t.roundT > 9) {
      let down = 0;
      for (let k = 0; k < t.pins.length; k++) if (pinDown(t, k)) down++;
      const strike = down === 10;
      emit('toy:bowling', { toy: t, down, strike });
      if (strike) {
        if (G.ui && G.ui.banner) G.ui.banner('ストライク!', '10本 全部倒した', { style: 'pass', duration: 2.2 });
        toWorld(t, 0, 1, 14, _v);
        if (G.particles) G.particles.emit('confetti', _v, { count: 70 });
      } else notify(down + '本 倒した', 'bowling', down >= 7 ? 'good' : 'info');
      t.state = 'done';
      t.roundT = 0;
    }
  } else if (t.state === 'done' && t.roundT > 3.5) resetPins(t);
}

function setupDominoes(t) {
  const RA = R();
  if (!RA) return;
  let k = 0;
  for (const v of t.vehicles) {
    if (!v || !validBody(v.body)) continue;
    try {
      if (v.setMode && v.mode !== 'physics') v.setMode('physics');
      const L = v.def && v.def.dims ? v.def.dims.length : 11;
      toWorld(t, 0, 0, 2 + k * 6.2, _v);
      const gy = surfaceY(_v.x, _v.z, t.pos.y);
      _pt.x = _v.x;
      _pt.y = gy + L / 2 + 0.15;
      _pt.z = _v.z;
      v.body.setTranslation(_pt, true);
      v.body.setRotation(yawQuat(t.yaw, -Math.PI / 2, _rot), true);
      _lin.x = _lin.y = _lin.z = 0;
      v.body.setLinvel(_lin, true);
      v.body.setAngvel(_lin, true);
      v.pos.set(_pt.x, _pt.y, _pt.z);
    } catch (err) {
      reportError(err, 'sandbox', 'domino.setup');
    }
    k++;
  }
  t.state = 'ready';
}

function pushDomino(t) {
  const v = t.vehicles.find((x) => x && validBody(x.body));
  if (!v) return false;
  if (t.state === 'setup') setupDominoes(t);
  const L = v.def && v.def.dims ? v.def.dims.length : 11;
  const m = v.body.mass();
  const tr = v.body.translation();
  _pt.x = tr.x;
  _pt.y = tr.y + L * 0.4;
  _pt.z = tr.z;
  _lin.x = Math.sin(t.yaw) * m * 2.2;
  _lin.y = 0;
  _lin.z = Math.cos(t.yaw) * m * 2.2;
  v.body.applyImpulseAtPoint(_lin, _pt, true);
  t.state = 'falling';
  t.t = 0;
  notify('ドミノスタート!', 'domino', 'good');
  return true;
}

function tickDominoes(t, dt) {
  t.t += dt;
  for (let i = t.vehicles.length - 1; i >= 0; i--) {
    const v = t.vehicles[i];
    if (!v || entGone(v)) t.vehicles.splice(i, 1);
  }
  if (t.state === 'setup' && t.t > 0.25) setupDominoes(t);
  else if (t.state === 'ready' && t.t > 3.5 && !t.pushed) {
    t.pushed = true;
    pushDomino(t);
  }
}

function craneToggle(t) {
  t.spin = !t.spin;
  t.acts[0].label = t.spin ? '回転を止める' : '回転させる';
  return true;
}

function craneSwing(t) {
  const b = t.ball && t.ball.body;
  if (!validBody(b)) return false;
  const a = t.yaw + t.angle;
  _lin.x = Math.cos(a) * 1500 * 9;
  _lin.y = 0;
  _lin.z = -Math.sin(a) * 1500 * 9;
  b.applyImpulse(_lin, true);
  if (G.audio) G.audio.play('whoosh', { pos: t.ball.pos, volume: 0.9, pitch: 0.5 });
  return true;
}

function tickCrane(t, dt) {
  if (t.spin) t.angle += t.speed * dt;
  t.model.group.rotation.y = t.angle;
  const a = t.yaw + t.angle;
  const tip = t.model.tip;
  const c = Math.cos(a);
  const s = Math.sin(a);
  _pt.x = t.pos.x + tip.x * c + tip.z * s;
  _pt.y = t.pos.y + tip.y;
  _pt.z = t.pos.z - tip.x * s + tip.z * c;
  if (validBody(t.anchor)) t.anchor.setNextKinematicTranslation(_pt);
  if (t.ball) syncPart(t.ball);
}

// ---- manager -----------------------------------------------------------------------------------------------------

export const toys = {
  defs: TOY_DEFS,
  ids: TOY_IDS,
  /** placed toys */
  list: [],
  /** rope records {a, b, joint, len, kind, internal} */
  ropes: RP.list,
  cap: TOY_CAP,
  fireworks,

  /** place(kind, {pos, yaw}) → toy | null (oldest recycled over the cap) */
  place(kind, opts) {
    if (!TOY_DEFS[kind] || !G.scene || !G.physics || !G.physics.world || !R()) return null;
    const o = opts || {};
    const p = G.player;
    const yaw = Number.isFinite(o.yaw) ? o.yaw : p ? p.yaw + Math.PI : 0;
    let x;
    let z;
    if (o.pos) {
      x = o.pos.x;
      z = o.pos.z;
    } else {
      const dist = kind === 'soccer' ? 4 : kind === 'carsoccer' ? 10 : kind === 'dominoes' ? 6 : kind === 'crane' ? 9 : kind === 'dancefloor' ? 6 : 5;
      x = (p ? p.pos.x : 0) + Math.sin(p ? p.yaw : 0) * dist;
      z = (p ? p.pos.z : 0) + Math.cos(p ? p.yaw : 0) * dist;
    }
    let ty = yaw;
    // soccer near a stadium → on its pitch
    if ((kind === 'soccer' || kind === 'carsoccer') && !o.pos && G.world && G.world.nearestPoi && p) {
      try {
        const poi = G.world.nearestPoi(p.pos.x, p.pos.z, 'stadium');
        const px = poi ? (poi.pos ? poi.pos.x : poi.x) : NaN;
        const pz = poi ? (poi.pos ? poi.pos.z : poi.z) : NaN;
        if (Number.isFinite(px) && Math.hypot(px - p.pos.x, pz - p.pos.z) < 160) {
          x = px;
          z = pz;
          ty = Number.isFinite(poi.yaw) ? poi.yaw : 0;
          notify('スタジアムのピッチに置いた', 'soccer');
        }
      } catch (_) {
        /* ignore */
      }
    }
    // the dominoes / crane face the way the player looks
    if ((kind === 'dominoes' || kind === 'bowling') && !Number.isFinite(o.yaw) && p) ty = p.yaw;
    const y = Number.isFinite(o.pos && o.pos.y) ? o.pos.y : surfaceY(x, z, p ? p.pos.y : NaN);
    // caps
    const lim = PER_KIND[kind] || 3;
    let same = 0;
    for (const t of this.list) if (t.toy === kind) same++;
    while (same >= lim) {
      const old = this.list.find((t) => t.toy === kind);
      if (!old) break;
      this.remove(old);
      same--;
    }
    while (this.list.length >= TOY_CAP) this.remove(this.list[0]);
    const t = new Toy(kind, x, y, z, ty);
    try {
      t.group.position.copy(t.pos);
      t.group.rotation.y = t.yaw;
      G.scene.add(t.group);
      BUILD[kind](t);
      G.entities.add(t);
    } catch (err) {
      reportError(err, 'sandbox', 'toy.place:' + kind);
      this._release(t);
      return null;
    }
    this.list.push(t);
    if (G.sandbox && G.sandbox.markUsed) G.sandbox.markUsed();
    emit('toy:place', { toy: t });
    if (G.particles) G.particles.emit('dust', t.pos, { count: 10, scale: 1.5 });
    return t;
  },

  /** remove(toy | part) → bool */
  remove(t) {
    const toy = t && t.sbxToy ? t.sbxToy : t;
    const i = this.list.indexOf(toy);
    if (i < 0) return false;
    this.list.splice(i, 1);
    this._release(toy);
    emit('toy:remove', { toy });
    return true;
  },

  _release(t) {
    t.alive = false;
    const ph = G.physics;
    try {
      if (t.toy === 'dancefloor') releaseDancers(t);
      if ((t.state === 'loading' || t.state === 'launch') && t.who) {
        const p = t.who;
        if (p.character && p.character.setVisible) p.character.setVisible(true);
        if (p.setControlEnabled) p.setControlEnabled(true);
      }
      for (let i = RP.list.length - 1; i >= 0; i--) {
        const r = RP.list[i];
        if (r.owner === t || (r.a.ent && r.a.ent.sbxToy === t) || (r.b.ent && r.b.ent.sbxToy === t)) removeRope(r);
      }
      for (const part of t.parts) {
        if (G.player && G.player.carrying === part && G.interaction && G.interaction.drop) G.interaction.drop();
        part.alive = false;
        if (part.body && validBody(part.body)) {
          ph.unbind(part.body);
          ph.remove(part.body);
        }
        part.body = null;
        if (part.obj && part.obj.parent) part.obj.parent.remove(part.obj);
        G.entities.remove(part);
      }
      t.parts.length = 0;
      for (const b of t.bodies) if (validBody(b)) ph.remove(b);
      t.bodies.length = 0;
      for (const c of t.colliders) ph.remove(c);
      t.colliders.length = 0;
      if (t.vehicles.length && G.sandbox && G.sandbox.remove) for (const v of t.vehicles) G.sandbox.remove(v);
      t.vehicles.length = 0;
      if (t.group.parent) t.group.parent.remove(t.group);
      if (t.model && t.model.tiles) t.model.tiles.dispose();
      G.entities.remove(t);
    } catch (err) {
      reportError(err, 'sandbox', 'toy.release');
    }
  },

  /** clear() — removes every toy, rope and firework */
  clear() {
    for (let i = this.list.length - 1; i >= 0; i--) this.remove(this.list[i]);
    this.clearRopes();
    fireworks.clear();
    cancelPending();
    tickFly();
    if (FLY.player) {
      FLY.until = 0;
      tickFly();
    }
  },

  clearRopes() {
    for (let i = RP.list.length - 1; i >= 0; i--) if (!RP.list[i].internal) removeRope(RP.list[i]);
    cancelPending();
  },

  /** connect({entity?, point}, {entity?, point}, {length, kind}) → rope | null */
  connect(a, b, opts) {
    return connect(a, b, opts);
  },
  removeRope,
  useTool,
  paintColor,
  /** paint(entity|null, point, normal, hex?) → label of what was painted (tests / missions) */
  paint: (e, point, normal, hex) => paintAt(e, point, normal, hex),

  /** count of every sandbox thing this module owns (global cap accounting) */
  count() {
    let r = 0;
    for (const x of RP.list) if (!x.internal) r++;
    return this.list.length + r;
  },

  fixedUpdate(dt) {
    for (const t of this.list) {
      try {
        if (t.toy === 'crane') tickCrane(t, dt);
        else if (t.toy === 'soccer' || t.toy === 'carsoccer') tickSoccer(t, dt);
        else if (t.toy === 'hoop') tickHoop(t, dt);
        else if (t.toy === 'bowling') tickBowling(t, dt);
      } catch (err) {
        reportError(err, 'sandbox', 'toy.fixed:' + t.toy);
      }
    }
  },

  update(dt) {
    const p = G.player;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      try {
        if (t.toy === 'cannon') tickCannon(t, dt);
        else if (t.toy === 'fireworks') tickFireworks(t, dt);
        else if (t.toy === 'dancefloor') tickDance(t, dt);
        else if (t.toy === 'dominoes') tickDominoes(t, dt);
        // far away and forgotten → clean up (toys are never saved)
        if (p && Math.hypot(p.pos.x - t.pos.x, p.pos.z - t.pos.z) > 900) this.remove(t);
      } catch (err) {
        reportError(err, 'sandbox', 'toy.update:' + t.toy);
      }
    }
    try {
      tickRopes(dt);
      fireworks.update(dt);
      tickFly();
    } catch (err) {
      reportError(err, 'sandbox', 'toy.ropes');
    }
  },

  stats() {
    const byKind = {};
    for (const t of this.list) byKind[t.toy] = (byKind[t.toy] || 0) + 1;
    let ropes = 0;
    for (const r of RP.list) if (!r.internal) ropes++;
    return { toys: this.list.length, byKind, ropes, pending: !!RP.pending, fireworks: fireworks.stats(), paint: TOOL_STATE.paint };
  },
};

void FW_COLORS;
export default toys;
