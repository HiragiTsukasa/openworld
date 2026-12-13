// MUGEN CITY — procedural humans: skinned mesh + procedural animator (createCharacter, G.characters,
// ARCHITECTURE §9 + §22).
//
// Every character is ONE SkinnedMesh (one draw call): a lofted, skinned body generated per shape key
// (char_geo.js, cached + shared, three LODs) and a per-character painted texture atlas (char_tex.js)
// with face, clothing prints, hair and expression decal cells. A 41-bone skeleton is driven by a
// layered, allocation-free procedural animator (char_anim.js poses + gait + IK solved here).
//
// Conventions other modules rely on:
// * `group` has its origin at the feet and faces +Z (the character's left hand is at +X).
// * Seated states (`sit`, `drive`, `ride`) keep the origin at FLOOR level under the seat: the hips
//   sit 0.3–0.75 m above the origin depending on the seat type (auto-detected from the vehicle the
//   group is parented to, or `setParams({seat})`).
// * `update(dt)` must be called once per rendered frame by the owner. The stride follows the real
//   movement of `group` (feet stay planted); `setParams({speed})` is the fallback when the group
//   is moved by something else.
// * Anchors from `bone(name)` are counter-scaled (props keep their real size). Hand anchors sit at
//   the grip with +Z along the fingers and +Y on the thumb side.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { BONES, B, PARENT, HELPERS, CH_BONES, C, C_POS, C_FL, C_FR, C_LIK, NCH, EULER_ORDER, ARM_BIND, REF_HEIGHT, UPPER_BONES } from './char_rig.js';
import { CHARACTER_PRESETS as PRESET_DATA, CIVILIAN_PRESETS, presetFor, resolveAppearance, cloneAppearance, normalizeSlot, toHex, toBuild, shapeKey, paintKey, HAIR_STYLE_NAMES, TOPS, BOTTOMS, SHOES, HATS, GLASSES, MASKS, BAGS } from './char_data.js';
import { acquireGeometry, releaseGeometry, skeletonBind, geometryCacheStats, profile } from './char_geo.js';
import { acquireAtlas, releaseAtlas, atlasCacheStats } from './char_tex.js';
import { POSES, ONESHOTS, STATE_FLAGS, LOCO, SEATS, makeGait, updateGait, smoothstep } from './char_anim.js';

/** squared camera distance within which characters keep animating while G.debug.advance renders nothing */
const HEADLESS_POSE_R2 = 90 * 90;

/** Every animation state name of ARCHITECTURE §9 (+ 'ragdoll', §22). */
export const CHARACTER_STATES = [
  'idle', 'walk', 'run', 'sprint', 'crouch', 'crouchWalk', 'jump', 'fall', 'land', 'climb', 'vault', 'swim',
  'swimIdle', 'dive', 'sit', 'drive', 'ride', 'punch', 'kick', 'aim1h', 'aim2h', 'shoot', 'reload', 'throw', 'carry',
  'push', 'hit', 'stagger', 'die', 'lie', 'getUp', 'handsUp', 'cower', 'flee', 'talk', 'phone', 'smoke', 'lean',
  'cheer', 'wave', 'point', 'dance1', 'dance2', 'dance3', 'parachute', 'glide', 'skydive', 'jetpack', 'grapple',
  'ragdoll',
];

/**
 * Appearance presets: every NPC archetype + 'player'. Values may be pools (picked by seed); see
 * char_data.js. `civilian`, `student` and `business` mix the gendered variants.
 */
export const CHARACTER_PRESETS = PRESET_DATA;

const PI = Math.PI;
const STATE_SET = new Set(CHARACTER_STATES);
// 'vault' is a one-shot style pose used as a state too
POSES.vault = (p, t, a) => ONESHOTS.vault.fn(p, Math.min(t, 0.74), a);

// ------------------------------------------------------------------------------------------------
// Static rig data
// ------------------------------------------------------------------------------------------------

const UPPER_MASK = new Uint8Array(NCH);
for (const n of UPPER_BONES) for (let k = 0; k < 3; k++) UPPER_MASK[C[n] + k] = 1;
const ARM_MASK_L = new Uint8Array(NCH);
const ARM_MASK_R = new Uint8Array(NCH);
for (const n of ['clavicleL', 'upperArmL', 'lowerArmL', 'handL', 'fingersL']) for (let k = 0; k < 3; k++) ARM_MASK_L[C[n] + k] = 1;
for (const n of ['clavicleR', 'upperArmR', 'lowerArmR', 'handR', 'fingersR']) for (let k = 0; k < 3; k++) ARM_MASK_R[C[n] + k] = 1;

// per animated bone: [bone index, euler order, kind] kind: 0 plain, 1 upper arm L, 2 upper arm R,
// 3 conj L (lower arm / hand), 4 conj R, 5 fingers L, 6 fingers R
const CH_INFO = CH_BONES.map((n) => {
  let kind = 0;
  if (n === 'upperArmL') kind = 1;
  else if (n === 'upperArmR') kind = 2;
  else if (n === 'lowerArmL' || n === 'handL') kind = 3;
  else if (n === 'lowerArmR' || n === 'handR') kind = 4;
  else if (n === 'fingersL') kind = 5;
  else if (n === 'fingersR') kind = 6;
  return { name: n, bone: B[n], order: EULER_ORDER[n] || 'XYZ', o: C[n], kind };
});
const CH_SPINE = CH_INFO.filter((c) => ['hips', 'spine', 'chest', 'neck', 'head', 'clavicleL', 'clavicleR'].includes(c.name));
const CH_ARMS = CH_INFO.filter((c) => /Arm|hand|fingers/.test(c.name));
const CH_LEGS = CH_INFO.filter((c) => /Leg|foot|toes/.test(c.name));

const S_FIX = [new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -ARM_BIND), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ARM_BIND)];
const S_INV = [S_FIX[0].clone().invert(), S_FIX[1].clone().invert()];
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const QI = new THREE.Quaternion();

// temporaries (single-threaded, never retained)
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _ikOut = new Float32Array(4);

/** euler → quaternion */
function eq(out, x, y, z, order) {
  _e.set(x, y, z, order);
  return out.setFromEuler(_e);
}

/**
 * two-bone IK in the parent frame of the first bone.
 * d: vector from the root joint to the target (parent frame). pole: preferred bend direction.
 * bendSign: +1 knee (shin rotates back, local +X normal), -1 elbow (forearm rotates forward).
 * Writes [pitch(x), twist(y), abduction(z), bend] (XZY euler of a bone hanging along -Y) to _ikOut.
 */
function solveTwoBone(dx, dy, dz, L1, L2, px, py, pz, bendSign) {
  let dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-5) {
    dx = 0;
    dy = -1;
    dz = 0;
    dist = 1e-5;
  }
  const tx = dx / dist;
  const ty = dy / dist;
  const tz = dz / dist;
  const dmin = Math.abs(L1 - L2) + 1e-3;
  const dmax = (L1 + L2) * 0.9995;
  const D = dist < dmin ? dmin : dist > dmax ? dmax : dist;
  let ca = (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D);
  ca = ca < -1 ? -1 : ca > 1 ? 1 : ca;
  const sa = Math.sqrt(1 - ca * ca);
  // bend direction: pole projected perpendicular to the target direction
  const pd = px * tx + py * ty + pz * tz;
  let bx = px - pd * tx;
  let by = py - pd * ty;
  let bz = pz - pd * tz;
  let bl = Math.hypot(bx, by, bz);
  if (bl < 1e-5) {
    bx = 0;
    by = 0;
    bz = 1;
    bl = 1;
  }
  bx /= bl;
  by /= bl;
  bz /= bl;
  const ux = ca * tx + sa * bx;
  const uy = ca * ty + sa * by;
  const uz = ca * tz + sa * bz;
  // second segment
  let fx = tx * D - ux * L1;
  let fy = ty * D - uy * L1;
  let fz = tz * D - uz * L1;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  let cb = ux * fx + uy * fy + uz * fz;
  cb = cb < -1 ? -1 : cb > 1 ? 1 : cb;
  const bend = Math.acos(cb);
  const r = Math.asin(ux < -1 ? -1 : ux > 1 ? 1 : ux);
  const p = Math.atan2(-uz, -uy);
  // bend-plane normal → twist
  let nx = uy * fz - uz * fy;
  let ny = uz * fx - ux * fz;
  let nz = ux * fy - uy * fx;
  const nl = Math.hypot(nx, ny, nz);
  let tw = 0;
  if (nl > 1e-4) {
    nx = (nx / nl) * bendSign;
    ny = (ny / nl) * bendSign;
    nz = (nz / nl) * bendSign;
    const cr = Math.cos(r);
    const sr = Math.sin(r);
    const cp = Math.cos(p);
    const sp = Math.sin(p);
    // X0 = Rx(p) Rz(r) (1,0,0), Z0 = Rx(p) (0,0,1)
    const x0x = cr;
    const x0y = sr * cp;
    const x0z = sr * sp;
    const z0y = -sp;
    const z0z = cp;
    tw = Math.atan2(-(ny * z0y + nz * z0z), nx * x0x + ny * x0y + nz * x0z);
  }
  _ikOut[0] = p;
  _ikOut[1] = tw;
  _ikOut[2] = r;
  _ikOut[3] = bend;
  return _ikOut;
}

/** IK-aware pose blend: out = lerp(A, Bp, k) (out may alias A) */
function blendPose(out, A, Bp, k) {
  const la = A[C_LIK];
  const lb = Bp[C_LIK];
  for (let i = 0; i < C_FL; i++) out[i] = A[i] + (Bp[i] - A[i]) * k;
  const wa = la * (1 - k);
  const wb = lb * k;
  const ws = wa + wb;
  if (ws > 1e-5) for (let i = C_FL; i < C_LIK; i++) out[i] = (A[i] * wa + Bp[i] * wb) / ws;
  else for (let i = C_FL; i < C_LIK; i++) out[i] = A[i] + (Bp[i] - A[i]) * k;
  out[C_LIK] = la + (lb - la) * k;
}
function blendMasked(out, src, k, mask) {
  for (let i = 0; i < NCH; i++) if (mask[i]) out[i] += (src[i] - out[i]) * k;
}

// ------------------------------------------------------------------------------------------------
// Materials
// ------------------------------------------------------------------------------------------------

function makeMaterial(texture) {
  const m = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.82, metalness: 0, envMapIntensity: 0.7 });
  m.name = 'character';
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMat;\nvarying vec2 vMat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMat;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vMat.x, 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vMat.y;');
  };
  m.customProgramCacheKey = () => 'mugen-character-1';
  return m;
}

function noRaycast() {}

// ------------------------------------------------------------------------------------------------
// Registry (for stats / debug)
// ------------------------------------------------------------------------------------------------

const live = new Set();
const stats = { updates: 0, poses: 0, skipped: 0, ms: 0, frames: 0, lastMs: 0 };

function seatTypeOf(group) {
  const vs = G.vehicles && G.vehicles.list;
  if (!vs) return null;
  let o = group.parent;
  for (let depth = 0; o && depth < 4; depth++, o = o.parent) {
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      if (v && v.model && v.model.group === o) return { vehicle: v };
    }
  }
  return null;
}

function seatFor(v, state, seatIndex) {
  const d = (v && v.def) || {};
  const cls = d.class;
  const id = d.id || '';
  const body = (d.flags && d.flags.body) || '';
  if (state === 'sit') {
    if (cls === 'bike' || cls === 'bicycle') return id === 'scooter' ? 'scooter' : 'motorcycle';
    return 'passenger';
  }
  if (cls === 'bike') return id === 'scooter' ? 'scooter' : 'motorcycle';
  if (cls === 'bicycle') return 'bicycle';
  if (cls === 'boat') return id === 'jetski' ? 'jetski' : seatIndex > 0 ? 'passenger' : 'boat';
  if (cls === 'heli') return 'heli';
  if (cls === 'plane') return 'plane';
  if (cls === 'tank') return 'tank';
  if (cls === 'bus' || body === 'bus') return 'bus';
  if (cls === 'truck' || body === 'box' || body === 'semi') return 'truck';
  if (body === 'kart') return 'kart';
  return 'car';
}

// ------------------------------------------------------------------------------------------------
// createCharacter
// ------------------------------------------------------------------------------------------------

/**
 * createCharacter(opts) → character (ARCHITECTURE §9).
 * opts: {seed, preset, gender:'m'|'f', age:'young'|'adult'|'old', build:'slim'|'average'|'heavy'|
 * 'muscular' (or a number), height, skin, face:{...}, hair:{style, color}, outfit:{top, bottom,
 * shoes, hat, glasses, mask, bag, headphones, gloves}, lod (0..2 → manual LOD), texSize (256/512/1024)}
 */
export function createCharacter(opts) {
  const o = opts || {};
  let app = resolveAppearance(o);
  const isPlayer = o.preset === 'player';
  // NPC atlases: 256² on low and wherever the big atlases are half size (quality key `atlasSize`: phones);
  // the player: 1024², 512² on low (pixel ratio 1)
  const lowQ = !!(G.quality && G.quality.level === 'low');
  const texSize = o.texSize > 0 ? o.texSize : isPlayer ? (lowQ ? 512 : 1024) : lowQ || (G.quality && G.quality.get('atlasSize') < 0.99) ? 256 : 512;

  const group = new THREE.Group();
  group.name = 'character';
  const rig = new THREE.Group();
  rig.name = 'rig';
  group.add(rig);

  // ---- skeleton --------------------------------------------------------------------------------
  const bones = BONES.map((n) => {
    const b = new THREE.Bone();
    b.name = n;
    return b;
  });
  for (let i = 0; i < BONES.length; i++) {
    const par = PARENT[BONES[i]];
    if (par) bones[B[par]].add(bones[i]);
  }
  rig.add(bones[B.root]);
  const inverses = bones.map(() => new THREE.Matrix4());
  const bindLocal = bones.map(() => new THREE.Vector3());
  const skeleton = new THREE.Skeleton(bones, inverses);
  const helpers = HELPERS.map((h) => [bones[B[h[0]]], bones[B[h[1]]], h[2]]);
  const legLen = { L1: 0.42, L2: 0.42 };
  const armLen = { L1: 0.28, L2: 0.25 };
  const legOff = [new THREE.Vector3(), new THREE.Vector3()];
  const hipsBind = new THREE.Vector3();
  let P = profile(app.gender, app.build, app.age);
  let scale = app.height / REF_HEIGHT;

  // anchors (counter-scaled props)
  const anchors = {};
  const mkAnchor = (name, boneName) => {
    const a = new THREE.Object3D();
    a.name = 'anchor:' + name;
    bones[B[boneName]].add(a);
    anchors[name] = a;
    return a;
  };
  mkAnchor('head', 'head');
  mkAnchor('chest', 'chest');
  mkAnchor('spine', 'spine');
  mkAnchor('hips', 'hips');
  mkAnchor('handL', 'handL');
  mkAnchor('handR', 'handR');
  mkAnchor('footL', 'footL');
  mkAnchor('footR', 'footR');
  mkAnchor('back', 'chest');

  function bindSkeleton() {
    P = profile(app.gender, app.build, app.age);
    scale = app.height / REF_HEIGHT;
    rig.scale.setScalar(scale);
    a.P = P;
    a.invScale = 1 / scale;
    a.old = app.age === 'old';
    a.female = app.gender === 'f';
    const pos = skeletonBind(app);
    for (let i = 0; i < BONES.length; i++) {
      const n = BONES[i];
      const w = pos[n] || [0, 0, 0];
      const par = PARENT[n];
      const pw = par ? pos[par] || [0, 0, 0] : [0, 0, 0];
      bindLocal[i].set(w[0] - pw[0], w[1] - pw[1], w[2] - pw[2]);
      bones[i].position.copy(bindLocal[i]);
      bones[i].quaternion.identity();
      bones[i].scale.set(1, 1, 1);
      inverses[i].makeTranslation(-w[0], -w[1], -w[2]);
    }
    hipsBind.fromArray(pos.hips);
    for (let k = 0; k < 2; k++) {
      const L = k === 0 ? 'L' : 'R';
      const hj = pos['upperLeg' + L];
      const kn = pos['lowerLeg' + L];
      const an = pos['foot' + L];
      legOff[k].set(hj[0] - pos.hips[0], hj[1] - pos.hips[1], hj[2] - pos.hips[2]);
      legLen.L1 = Math.hypot(kn[0] - hj[0], kn[1] - hj[1], kn[2] - hj[2]);
      legLen.L2 = Math.hypot(an[0] - kn[0], an[1] - kn[1], an[2] - kn[2]);
    }
    armLen.L1 = P.upperArm;
    armLen.L2 = P.foreArm;
    // anchors
    const inv = 1 / scale;
    const hc = P.headC;
    anchors.head.position.set(hc[0] - pos.head[0], hc[1] - pos.head[1], hc[2] - pos.head[2]);
    anchors.chest.position.set(0, 0.05, 0.02);
    anchors.back.position.set(0, -0.02, -0.14);
    anchors.back.rotation.set(0, PI, 0);
    for (const s of [1, -1]) {
      const L = s > 0 ? 'L' : 'R';
      const h = anchors['hand' + L];
      const dB = _v.set(s * Math.sin(ARM_BIND), -Math.cos(ARM_BIND), 0);
      h.position.copy(dB).multiplyScalar(P.hand * 0.42);
      h.position.z += 0.012;
      // +Z along the fingers, +Y towards the thumb (+Z of the hand), X = Y × Z
      _v2.set(0, 0, 1);
      _v3.crossVectors(_v2, dB).normalize();
      _m.makeBasis(_v3, _v2, dB);
      h.quaternion.setFromRotationMatrix(_m);
      const f = anchors['foot' + L];
      f.position.set(0, -P.ankleY, 0.05);
    }
    for (const k in anchors) anchors[k].scale.setScalar(inv);
    skeleton.boneInverses = inverses;
  }

  // ---- animation context -------------------------------------------------------------------------
  const a = {
    P,
    var: ((app.seed >>> 0) % 1000) / 1000,
    old: false,
    female: false,
    invScale: 1,
    gait: makeGait(),
    speed: 0,
    runBlend: 0,
    crouchK: 0,
    sprintK: 0,
    moveX: 0,
    moveZ: 1,
    velX: 0,
    velY: 0,
    velZ: 0,
    turnRate: 0,
    accel: 0,
    aimPitch: 0,
    aimYaw: 0,
    turn: 0,
    lean: 0,
    seat: null,
    pedalPhase: 0,
    handTargetOn: 0,
    handL: [0, 0, 0],
    handR: [0, 0, 0],
    expr: 0,
    mouthOpen: 0,
    talking: 0,
    upperAim: 0,
    legFK: 0,
    combo: 0,
    hitX: 0,
    hitZ: -1,
    dieDir: 0,
    dead: 0,
    tumble: 1,
  };
  bindSkeleton();

  // ---- mesh --------------------------------------------------------------------------------------
  let lod = o.lod !== undefined && o.lod !== null ? Math.max(0, Math.min(2, o.lod | 0)) : 0;
  let autoLod = !(o.lod !== undefined && o.lod !== null);
  let geo = acquireGeometry(app, lod);
  let atlas = acquireAtlas(app, texSize);
  if (!atlas.material) atlas.material = makeMaterial(atlas.texture);
  const mesh = new THREE.SkinnedMesh(geo.geometry, atlas.material);
  mesh.name = 'character-body';
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.raycast = noRaycast;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
  rig.add(mesh);
  mesh.bind(skeleton, new THREE.Matrix4());
  let lastSeen = -1;
  mesh.onBeforeRender = () => {
    lastSeen = G.time.frame;
  };

  // ---- state -------------------------------------------------------------------------------------
  const base = new Float32Array(NCH);
  const tmp = new Float32Array(NCH);
  const osBuf = new Float32Array(NCH);
  const from = new Float32Array(NCH);
  const cur = new Float32Array(NCH);
  const params = { speed: 0, turn: 0, lean: 0, aimPitch: 0, aimYaw: 0, lookAt: null, moveX: 0, moveZ: 0, seat: null, tumble: 1, velocity: null };
  let state = 'idle';
  let stateTime = 0;
  let fade = 1;
  let fadeTime = 0.2;
  let oneShot = null;
  let lastPunchEnd = -10;
  let clock = 0;
  let disposed = false;
  let visible = true;
  let upper = null; // {name, w, target, t}
  let recoilV = 0;
  let recoilX = 0;
  let look = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let accum = 0;
  let frameSkip = 0;
  let updates = 0;
  const ik = {
    handL: { target: null, w: 0, cur: 0 },
    handR: { target: null, w: 0, cur: 0 },
    footL: { target: null, w: 0, cur: 0 },
    footR: { target: null, w: 0, cur: 0 },
  };
  let seatInfo = null;
  let seatChecked = false;
  // motion measurement
  const lastPos = new THREE.Vector3();
  let lastYaw = 0;
  let hasLast = false;
  let speedS = 0;
  let turnS = 0;
  let lastSpeed = 0;
  // expressions
  const face = { lids: 0, smile: 0, open: 0, grim: 0, blinkT: 1.5 + a.var * 3, blink: -1, manual: null, manualT: 0, talkPh: 0 };
  let tailX = 0;
  let tailZ = 0;
  let tailVX = 0;
  let tailVZ = 0;

  function beginFade(seconds) {
    from.set(cur);
    fade = 0;
    fadeTime = seconds > 0 ? seconds : 0.0001;
  }

  // ---- pose evaluation ---------------------------------------------------------------------------
  function evalPose(name, t, out) {
    out.fill(0);
    const fn = POSES[name] || POSES.idle;
    fn(out, t, a);
  }

  function seatName() {
    if (params.seat && SEATS[params.seat]) return params.seat;
    if (!seatChecked) {
      seatChecked = true;
      seatInfo = seatTypeOf(group);
    }
    if (seatInfo && seatInfo.vehicle) {
      const v = seatInfo.vehicle;
      let idx = 0;
      if (v.seats) for (let i = 0; i < v.seats.length; i++) if (v.seats[i] && v.seats[i].occupant && v.seats[i].occupant.character === character) idx = i;
      return seatFor(v, state, idx);
    }
    return state === 'drive' ? 'car' : state === 'ride' ? 'motorcycle' : 'sit';
  }

  function measure(dt) {
    const p = group.position;
    const yaw = group.rotation.y;
    let dx = 0;
    let dz = 0;
    let dy = 0;
    let dyaw = 0;
    if (hasLast && dt > 0) {
      dx = p.x - lastPos.x;
      dy = p.y - lastPos.y;
      dz = p.z - lastPos.z;
      if (dx * dx + dz * dz > 4 || Math.abs(dy) > 4) {
        dx = dy = dz = 0;
        resetGait();
      }
      dyaw = yaw - lastYaw;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    }
    lastPos.copy(p);
    lastYaw = yaw;
    hasLast = true;
    const inv = dt > 0 ? 1 / dt : 0;
    // world → character local (left = +X, forward = +Z)
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let lx = (dx * c - dz * s) * inv;
    let lz = (dx * s + dz * c) * inv;
    const measured = Math.hypot(lx, lz);
    const want = Math.max(0, Number(params.speed) || 0);
    let v = measured;
    if (want > measured + 0.15 && measured < 0.2) {
      // moved by something else: synthesize from params (move vector or forward)
      const mx = params.moveX;
      const mz = params.moveZ;
      const ml = Math.hypot(mx, mz);
      if (ml > 0.01) {
        lx = (-mx / ml) * want;
        lz = (mz / ml) * want;
      } else {
        lx = 0;
        lz = want;
      }
      v = want;
    }
    const k = 1 - Math.exp(-dt * 10);
    speedS += (v - speedS) * k;
    const tr = dt > 0 ? dyaw * inv : 0;
    turnS += (tr - turnS) * (1 - Math.exp(-dt * 6));
    const invS = a.invScale;
    a.velX = lx * invS;
    a.velY = dy * inv * invS;
    a.velZ = lz * invS;
    a.speed = speedS * invS;
    if (v > 0.05) {
      const dl = Math.hypot(lx, lz) || 1;
      const kd = 1 - Math.exp(-dt * 12);
      a.moveX += (lx / dl - a.moveX) * kd;
      a.moveZ += (lz / dl - a.moveZ) * kd;
      const ml = Math.hypot(a.moveX, a.moveZ) || 1;
      a.moveX /= ml;
      a.moveZ /= ml;
    }
    a.turnRate = dyaw * inv * 0 + turnS;
    a.rawTurn = tr;
    const acc = dt > 0 ? (speedS - lastSpeed) * inv : 0;
    a.accel += (acc - a.accel) * (1 - Math.exp(-dt * 5));
    lastSpeed = speedS;
    const rb = smoothstep(2.0, 3.1, a.speed);
    a.runBlend += (rb - a.runBlend) * (1 - Math.exp(-dt * 6));
  }

  function resetGait() {
    const g = a.gait;
    for (let i = 0; i < 2; i++) {
      g.x[i] = 0;
      g.z[i] = 0;
      g.st[i] = 1;
      g.lift[i] = 0;
      g.pitch[i] = 0;
      g.toe[i] = 0;
    }
  }

  // ---- apply to the skeleton --------------------------------------------------------------------
  function setBoneFromChannels(info, v0, v1, v2) {
    const b = bones[info.bone];
    switch (info.kind) {
      case 1:
        eq(b.quaternion, v0, v1, v2, info.order).multiply(S_FIX[0]);
        break;
      case 2:
        eq(b.quaternion, v0, v1, v2, info.order).multiply(S_FIX[1]);
        break;
      case 3:
        eq(_q, v0, v1, v2, info.order);
        b.quaternion.copy(S_INV[0]).multiply(_q).multiply(S_FIX[0]);
        break;
      case 4:
        eq(_q, v0, v1, v2, info.order);
        b.quaternion.copy(S_INV[1]).multiply(_q).multiply(S_FIX[1]);
        break;
      case 5:
      case 6: {
        const s = info.kind === 5 ? 1 : -1;
        b.quaternion.setFromAxisAngle(Z_AXIS, -s * v0);
        const tip = bones[info.kind === 5 ? B.fingertipsL : B.fingertipsR];
        tip.quaternion.setFromAxisAngle(Z_AXIS, -s * v0 * 0.85);
        break;
      }
      default:
        eq(b.quaternion, v0, v1, v2, info.order);
    }
  }

  /** rig-space position + rotation of the clavicle chain end (shoulder joint) for side s */
  function shoulderFrame(s, outPos, outQ) {
    const hips = bones[B.hips];
    const sp = bones[B.spine];
    const ch = bones[B.chest];
    const cl = bones[s > 0 ? B.clavicleL : B.clavicleR];
    const ua = bones[s > 0 ? B.upperArmL : B.upperArmR];
    outQ.copy(hips.quaternion);
    outPos.copy(hips.position);
    outPos.add(_v4.copy(sp.position).applyQuaternion(outQ));
    outQ.multiply(sp.quaternion);
    outPos.add(_v4.copy(ch.position).applyQuaternion(outQ));
    outQ.multiply(ch.quaternion);
    outPos.add(_v4.copy(cl.position).applyQuaternion(outQ));
    outQ.multiply(cl.quaternion);
    outPos.add(_v4.copy(ua.position).applyQuaternion(outQ));
  }

  function worldToRig(src, out) {
    if (src.isObject3D) src.getWorldPosition(out);
    else out.set(src.x, src.y, src.z);
    return out.applyMatrix4(_m.copy(rig.matrixWorld).invert());
  }

  function armIK(s, tx, ty, tz, w) {
    if (w <= 0.001) return;
    shoulderFrame(s, _v, _q2);
    _q3.copy(_q2).invert();
    // the target is the grip point (bone('hand*') anchor), which continues the forearm by the palm
    // length: find the wrist position whose forearm direction puts the grip on the target
    _v2.set(tx - _v.x, ty - _v.y, tz - _v.z).applyQuaternion(_q3);
    const gx = _v2.x;
    const gy = _v2.y;
    const gz = _v2.z;
    const g = P.hand * 0.42;
    const L1 = armLen.L1;
    const L2 = armLen.L2;
    // elbow pole (clavicle frame): out, slightly down, back
    const px = s * 0.55;
    const py = -0.35;
    const pz = -0.75;
    const dl = _v2.length() || 1;
    _v2.multiplyScalar(Math.max(0.05, dl - g) / dl);
    for (let it = 0; it < 3; it++) {
      // elbow of the current wrist guess (law of cosines, bent towards the pole)
      let d = _v2.length() || 1e-6;
      const dc = Math.min(L1 + L2 - 1e-4, Math.max(Math.abs(L1 - L2) + 1e-4, d));
      const nx = _v2.x / d;
      const ny = _v2.y / d;
      const nz = _v2.z / d;
      const ca = Math.max(-1, Math.min(1, (L1 * L1 + dc * dc - L2 * L2) / (2 * L1 * dc)));
      const sa = Math.sqrt(1 - ca * ca);
      const pd = px * nx + py * ny + pz * nz;
      let qx = px - pd * nx;
      let qy = py - pd * ny;
      let qz = pz - pd * nz;
      const ql = Math.hypot(qx, qy, qz) || 1;
      qx /= ql;
      qy /= ql;
      qz /= ql;
      const ex = L1 * (ca * nx + sa * qx);
      const ey = L1 * (ca * ny + sa * qy);
      const ez = L1 * (ca * nz + sa * qz);
      // forearm direction (towards the reachable wrist) → wrist = grip − dir · palm
      d = dc;
      let fx = nx * d - ex;
      let fy = ny * d - ey;
      let fz = nz * d - ez;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      _v2.set(gx - fx * g, gy - fy * g, gz - fz * g);
    }
    const r = solveTwoBone(_v2.x, _v2.y, _v2.z, L1, L2, px, py, pz, -1);
    const ou = s > 0 ? C.upperArmL : C.upperArmR;
    const ol = s > 0 ? C.lowerArmL : C.lowerArmR;
    cur[ou] += (r[0] - cur[ou]) * w;
    cur[ou + 1] += (r[1] - cur[ou + 1]) * w;
    cur[ou + 2] += (r[2] - cur[ou + 2]) * w;
    cur[ol] += (-r[3] - cur[ol]) * w;
    cur[ol + 1] *= 1 - w * 0.5;
  }

  function legIK(side, w) {
    const k = side > 0 ? 0 : 1;
    const o = side > 0 ? C_FL : C_FR;
    const hips = bones[B.hips];
    // hip joint (rig space)
    _v.copy(legOff[k]).applyQuaternion(hips.quaternion).add(hips.position);
    _q3.copy(hips.quaternion).invert();
    _v2.set(cur[o] - _v.x, cur[o + 1] - _v.y, cur[o + 2] - _v.z).applyQuaternion(_q3);
    // pole: forward in the character frame (expressed in the hips frame), slightly outward
    _v3.set(side * 0.08, 0, 1).applyQuaternion(_q3);
    const r = solveTwoBone(_v2.x, _v2.y, _v2.z, legLen.L1, legLen.L2, _v3.x, _v3.y, _v3.z, 1);
    const ou = side > 0 ? C.upperLegL : C.upperLegR;
    const ol = side > 0 ? C.lowerLegL : C.lowerLegR;
    cur[ou] += (r[0] - cur[ou]) * w;
    cur[ou + 1] += (r[1] - cur[ou + 1]) * w;
    cur[ou + 2] += (r[2] - cur[ou + 2]) * w;
    cur[ol] += (r[3] - cur[ol]) * w;
    cur[ol + 1] *= 1 - w;
    cur[ol + 2] *= 1 - w;
  }

  /** foot orientation after IK: level with the character frame, pitched by the target */
  function footIK(side, w) {
    const o = side > 0 ? C_FL : C_FR;
    const hips = bones[B.hips];
    const ul = bones[side > 0 ? B.upperLegL : B.upperLegR];
    const ll = bones[side > 0 ? B.lowerLegL : B.lowerLegR];
    const ft = bones[side > 0 ? B.footL : B.footR];
    _q.copy(hips.quaternion).multiply(ul.quaternion).multiply(ll.quaternion).invert();
    eq(_q2, cur[o + 3], side * 0.06, 0, 'YXZ');
    _q.multiply(_q2);
    ft.quaternion.slerp(_q, w);
  }

  function applyPose(level, dt) {
    const hips = bones[B.hips];
    hips.position.set(bindLocal[B.hips].x + cur[C_POS], bindLocal[B.hips].y + cur[C_POS + 1], bindLocal[B.hips].z + cur[C_POS + 2]);
    for (let i = 0; i < CH_SPINE.length; i++) {
      const c = CH_SPINE[i];
      setBoneFromChannels(c, cur[c.o], cur[c.o + 1], cur[c.o + 2]);
    }
    // arm IK (setIK world targets / seat hand targets)
    if (level < 2) {
      const seatW = Math.min(1, a.handTargetOn) * a.handTargetW;
      for (let k = 0; k < 2; k++) {
        const s = k === 0 ? 1 : -1;
        const h = k === 0 ? ik.handL : ik.handR;
        let w = seatW;
        let tx = (k === 0 ? a.handL[0] : a.handR[0]) * a.invScale;
        let ty = (k === 0 ? a.handL[1] : a.handR[1]) * a.invScale;
        let tz = (k === 0 ? a.handL[2] : a.handR[2]) * a.invScale;
        if (h.cur > 0.001 && h.target) {
          worldToRig(h.target, _v4);
          if (w > 0) {
            tx += (_v4.x - tx) * h.cur;
            ty += (_v4.y - ty) * h.cur;
            tz += (_v4.z - tz) * h.cur;
          } else {
            tx = _v4.x;
            ty = _v4.y;
            tz = _v4.z;
          }
          w = Math.max(w, h.cur);
        }
        if (w > 0.001) armIK(s, tx, ty, tz, w);
      }
    }
    for (let i = 0; i < CH_ARMS.length; i++) {
      const c = CH_ARMS[i];
      if (level === 2 && (c.kind === 5 || c.kind === 6)) continue;
      setBoneFromChannels(c, cur[c.o], cur[c.o + 1], cur[c.o + 2]);
    }
    // foot IK overrides (setIK): the target is the sole point (bone('foot*') anchor), the solver
    // places the ankle above it; a lone override on an FK pose drives only its own leg
    const lik = cur[C_LIK];
    let likL = lik;
    let likR = lik;
    for (let k = 0; k < 2; k++) {
      const h = k === 0 ? ik.footL : ik.footR;
      if (h.cur > 0.001 && h.target) {
        const o = k === 0 ? C_FL : C_FR;
        worldToRig(h.target, _v4);
        _v4.y += P.ankleY;
        _v4.z -= 0.05;
        if (lik < 0.01) {
          cur[o] = _v4.x;
          cur[o + 1] = _v4.y;
          cur[o + 2] = _v4.z;
          cur[o + 3] = 0;
          if (k === 0) likL = h.cur;
          else likR = h.cur;
        } else {
          cur[o] += (_v4.x - cur[o]) * h.cur;
          cur[o + 1] += (_v4.y - cur[o + 1]) * h.cur;
          cur[o + 2] += (_v4.z - cur[o + 2]) * h.cur;
        }
      }
    }
    if (likL > 0.001 && a.legFK !== 1) legIK(1, likL);
    if (likR > 0.001 && a.legFK !== -1) legIK(-1, likR);
    for (let i = 0; i < CH_LEGS.length; i++) {
      const c = CH_LEGS[i];
      setBoneFromChannels(c, cur[c.o], cur[c.o + 1], cur[c.o + 2]);
    }
    if (likL > 0.001 && a.legFK !== 1) footIK(1, likL);
    if (likR > 0.001 && a.legFK !== -1) footIK(-1, likR);
    // helper bones (half rotations)
    if (level < 2) {
      for (let i = 0; i < helpers.length; i++) {
        const h = helpers[i];
        h[0].quaternion.slerpQuaternions(QI, h[1].quaternion, h[2]);
      }
    } else {
      for (let i = 0; i < helpers.length; i++) helpers[i][0].quaternion.identity();
    }
    // bounding sphere follows the pelvis
    mesh.boundingSphere.center.set(hips.position.x, hips.position.y, hips.position.z);
    if (level === 0) applyFace(dt);
  }

  function applyFace(dt) {
    // blink
    face.blinkT -= dt;
    if (face.blinkT <= 0 && face.blink < 0) {
      face.blink = 0;
      face.blinkT = 2 + Math.random() * 4;
    }
    let blinkV = 0;
    if (face.blink >= 0) {
      face.blink += dt;
      const t = face.blink / 0.16;
      blinkV = t < 0.4 ? t / 0.4 : t < 1 ? 1 - (t - 0.4) / 0.6 : 0;
      if (t >= 1) face.blink = -1;
    }
    let e = a.expr;
    if (face.manual !== null) {
      e = face.manual;
      if (face.manualT > 0) {
        face.manualT -= dt;
        if (face.manualT <= 0) face.manual = null;
      }
    }
    let lids = 0;
    let smile = 0;
    let open = 0;
    let grim = 0;
    switch (e) {
      case 1:
        smile = 1;
        lids = 0.12;
        break;
      case 2:
        open = 1;
        break;
      case 3:
        grim = 1;
        lids = 0.28;
        break;
      case 4:
        grim = 1;
        lids = 0.55;
        break;
      case 5:
        lids = 0.92;
        open = 0.45;
        blinkV = 0;
        break;
      default:
        break;
    }
    if (a.mouthOpen > open) open = a.mouthOpen;
    if (a.talking > 0) {
      face.talkPh += dt * 11;
      const tk = Math.abs(Math.sin(face.talkPh) * Math.sin(face.talkPh * 0.37 + 1));
      open = Math.max(open, a.talking * (0.25 + 0.75 * tk));
      if (smile > 0) smile = 0;
    }
    const k = 1 - Math.exp(-dt * 14);
    face.lids += (lids - face.lids) * k;
    face.smile += (smile - face.smile) * k;
    face.open += (open - face.open) * (1 - Math.exp(-dt * 25));
    face.grim += (grim - face.grim) * k;
    const lv = Math.max(face.lids, blinkV);
    bones[B.lids].scale.set(1, lv > 0.02 ? lv : 1e-4, 1);
    // one mouth decal at a time (the strongest)
    const ms = face.smile;
    const mo = face.open;
    const mg = face.grim;
    const top = mo >= ms && mo >= mg ? 1 : ms >= mg ? 0 : 2;
    const sc = (v, on) => (on && v > 0.04 ? v : 1e-4);
    bones[B.mouthSmile].scale.set(1, sc(Math.min(1, ms * 1.4), top === 0), 1);
    bones[B.mouthOpen].scale.set(1, sc(mo, top === 1), 1);
    bones[B.mouthGrim].scale.set(1, sc(Math.min(1, mg * 1.4), top === 2), 1);
    // pony tail / twin tails: damped spring driven by the body motion
    const tail = bones[B.hairTail];
    const tx = -cur[C.head] * 0.7 - cur[C.spine] * 0.5 + a.accel * 0.03 + a.speed * 0.04;
    const tz = -cur[C.head + 2] * 0.7 + a.turnRate * 0.12;
    tailVX += ((tx - tailX) * 60 - tailVX * 7) * dt;
    tailVZ += ((tz - tailZ) * 60 - tailVZ * 7) * dt;
    tailX += tailVX * dt;
    tailZ += tailVZ * dt;
    tail.rotation.set(tailX, 0, tailZ);
  }

  function chooseLod() {
    const cam = G.camera;
    if (!cam) return;
    const e = group.matrixWorld.elements;
    const ce = cam.matrixWorld.elements;
    const dx = e[12] - ce[12];
    const dy = e[13] - ce[13];
    const dz = e[14] - ce[14];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    let want = lod;
    if (isPlayer) want = d < 30 ? 0 : d < 70 ? 1 : 2;
    else if (lod === 0) want = d > 16 ? (d > 42 ? 2 : 1) : 0;
    else if (lod === 1) want = d < 13 ? 0 : d > 42 ? 2 : 1;
    else want = d < 13 ? 0 : d < 36 ? 1 : 2;
    if (want !== lod) setLodInternal(want);
  }

  function setLodInternal(level) {
    level = Math.max(0, Math.min(2, level | 0));
    if (level === lod && geo) return;
    const next = acquireGeometry(app, level);
    releaseGeometry(geo);
    geo = next;
    mesh.geometry = geo.geometry;
    lod = level;
    mesh.castShadow = level < 2;
  }

  function refreshAppearance(prev) {
    const shapeChanged = shapeKey(prev, 0) !== shapeKey(app, 0);
    const bodyChanged = prev.gender !== app.gender || prev.build !== app.build || prev.age !== app.age || prev.height !== app.height;
    if (bodyChanged) {
      bindSkeleton();
      mesh.bind(skeleton, new THREE.Matrix4());
    }
    if (shapeChanged || bodyChanged) {
      const next = acquireGeometry(app, lod);
      releaseGeometry(geo);
      geo = next;
      mesh.geometry = geo.geometry;
    }
    if (paintKey(prev, texSize) !== paintKey(app, texSize)) {
      const na = acquireAtlas(app, texSize);
      if (!na.material) na.material = makeMaterial(na.texture);
      releaseAtlas(atlas);
      atlas = na;
      mesh.material = atlas.material;
    }
    character.height = app.height;
    character.radius = radiusOf();
  }

  function radiusOf() {
    const b = app.build === 'heavy' ? 1.12 : app.build === 'muscular' ? 1.06 : app.build === 'slim' ? 0.94 : 1;
    return 0.27 * b * (app.height / REF_HEIGHT);
  }

  function mergeOutfit(partial) {
    const outfit = app.outfit;
    for (const k of Object.keys(partial)) {
      if (!(k in outfit)) continue;
      outfit[k] = normalizeSlot(k, partial[k], outfit[k], null, app.gender);
    }
  }

  // ---- the character object -----------------------------------------------------------------------
  const character = {
    group,
    height: app.height,
    radius: radiusOf(),
    /** current base state name */
    get state() {
      return state;
    },
    set state(v) {
      this.setState(v);
    },

    /**
     * setState(name, params?) — switches the animation state with a cross-fade (`params.fade`
     * seconds, default 0.2). Unknown names fall back to 'idle'. Extra params are merged like
     * setParams(); `params.dir` (die / hit direction, world Vector3 the blow travels) is accepted.
     */
    setState(name, p) {
      if (!STATE_SET.has(name) || !POSES[name]) name = 'idle';
      if (p) this.setParams(p);
      if (p && p.dir) setHitDir(p.dir);
      if (name === state) return;
      const prev = state;
      state = name;
      stateTime = 0;
      seatChecked = false;
      if (name === 'die' || name === 'lie') {
        a.dead = name === 'lie' || (p && p.dead) ? 1 : 0;
        if (!(p && p.dir)) a.dieDir = a.hitZ > 0.5 ? 1 : a.hitX > 0.5 ? 3 : a.hitX < -0.5 ? 2 : Math.abs(a.hitZ) > 0.5 ? 0 : (app.seed >>> 2) % 4;
      }
      if (!LOCO[name] && LOCO[prev] === undefined) resetGait();
      if (name === 'ragdoll') a.tumble = params.tumble;
      beginFade(p && p.fade !== undefined ? p.fade : name === 'die' ? 0.12 : 0.2);
    },

    /**
     * setParams({speed, turn, lean, aimPitch, aimYaw, lookAt, move, seat, tumble, velocity}) —
     * continuous inputs. speed (m/s, fallback when the group is not moved), turn (-1..1 steering /
     * glide bank), lean (bike lean), aimPitch (+ = down, rad), aimYaw (+ = left of the body, rad),
     * lookAt (world Vector3 / Object3D or null), move ({x, y} or [x, y]: local strafe (+x = right)
     * / forward), seat (SEATS name override), tumble (0..1 ragdoll flail), velocity (world Vector3
     * for 'ragdoll').
     */
    setParams(p) {
      if (!p) return;
      if (p.speed !== undefined) params.speed = Number(p.speed) || 0;
      if (p.turn !== undefined) a.turn = Math.max(-1.5, Math.min(1.5, Number(p.turn) || 0));
      if (p.lean !== undefined) a.lean = Number(p.lean) || 0;
      if (p.aimPitch !== undefined) a.aimPitch = Math.max(-1.4, Math.min(1.4, Number(p.aimPitch) || 0));
      if (p.aimYaw !== undefined) a.aimYaw = Math.max(-PI, Math.min(PI, Number(p.aimYaw) || 0));
      if (p.lookAt !== undefined) params.lookAt = p.lookAt || null;
      if (p.move !== undefined) {
        const m = p.move;
        if (!m) params.moveX = params.moveZ = 0;
        else if (Array.isArray(m)) {
          params.moveX = Number(m[0]) || 0;
          params.moveZ = Number(m[1]) || 0;
        } else {
          params.moveX = Number(m.x) || 0;
          params.moveZ = Number(m.y !== undefined ? m.y : m.z) || 0;
        }
      }
      if (p.seat !== undefined) params.seat = p.seat || null;
      if (p.tumble !== undefined) params.tumble = a.tumble = Math.max(0, Math.min(1, Number(p.tumble) || 0));
      if (p.velocity !== undefined) params.velocity = p.velocity || null;
    },

    /** update(dt) — advances the animation and writes the pose to the skeleton. */
    update(dt) {
      if (disposed || !(dt >= 0)) return;
      if (dt > 0.1) dt = 0.1;
      const t0 = performance.now();
      clock += dt;
      stateTime += dt;
      updates++;
      measure(dt);
      if (params.velocity && state === 'ragdoll') {
        const v = params.velocity;
        const yaw = group.rotation.y;
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        a.velX = v.x * c - v.z * s;
        a.velZ = v.x * s + v.z * c;
        a.velY = v.y;
      }
      // smoothed modifiers
      const kc = 1 - Math.exp(-dt * 8);
      a.crouchK += ((state === 'crouch' || state === 'crouchWalk' ? 1 : 0) - a.crouchK) * kc;
      a.sprintK += ((state === 'sprint' ? 1 : 0) - a.sprintK) * kc;
      for (const k in ik) {
        const h = ik[k];
        h.cur += ((h.target ? h.w : 0) - h.cur) * (1 - Math.exp(-dt * 10));
      }
      if (upper) {
        upper.t += dt;
        upper.w += (upper.target - upper.w) * (1 - Math.exp(-dt * 10));
        if (upper.target === 0 && upper.w < 0.01) upper = null;
      }
      recoilV += (-recoilX * 220 - recoilV * 18) * dt;
      recoilX += recoilV * dt;
      if (state === 'ride') {
        const v = seatInfo && seatInfo.vehicle ? Math.abs(seatInfo.vehicle.speed || 0) : Math.abs(params.speed);
        a.pedalPhase += dt * Math.min(14, v * 1.7);
      }

      // one-shot timing (runs even when the pose is skipped)
      let osW = 0;
      let os = null;
      if (oneShot) {
        oneShot.t += dt;
        const d = oneShot.def;
        if (oneShot.t >= oneShot.dur) {
          const done = oneShot.onDone;
          if (oneShot.name === 'punch') lastPunchEnd = clock;
          oneShot = null;
          if (typeof done === 'function') {
            try {
              done();
            } catch (err) {
              G.reportError(err, 'characters', 'oneShot.onDone');
            }
          }
        } else {
          os = oneShot;
          const fi = d.fadeIn || 0.05;
          const fo = d.fadeOut || 0.12;
          osW = Math.min(1, os.t / fi, (os.dur - os.t) / fo);
          osW = osW < 0 ? 0 : osW;
          osW = osW * osW * (3 - 2 * osW);
        }
      }

      // LOD / visibility / update rate
      if (autoLod && (updates % 8 === 0 || updates < 3)) chooseLod();
      let offscreen = lastSeen >= 0 && G.time.frame - lastSeen > 3 && !character.alwaysUpdate;
      // G.debug.advance(…, {render: false}) draws nothing, so nobody is "seen": characters near
      // the camera keep animating (riders stay seated, tests read real poses)
      if (offscreen && G.debug && G.debug.simNoRender && G.camera) {
        const m = group.matrixWorld.elements;
        const cp = G.camera.position;
        const dx = m[12] - cp.x;
        const dy = m[13] - cp.y;
        const dz = m[14] - cp.z;
        if (dx * dx + dy * dy + dz * dz < HEADLESS_POSE_R2) offscreen = false;
      }
      let level = lod;
      if (!visible || offscreen) {
        frameSkip++;
        if (frameSkip < 12 || !visible) {
          stats.skipped++;
          return;
        }
        level = 2;
      }
      frameSkip = 0;
      if (lod === 2 && !character.alwaysUpdate) {
        accum += dt;
        if (updates % 3 !== 0) {
          stats.skipped++;
          return;
        }
      }
      const pdt = lod === 2 ? accum + dt : dt;
      accum = 0;

      // ---- pose ----------------------------------------------------------------------------------
      a.expr = 0;
      a.mouthOpen = 0;
      a.talking = 0;
      a.legFK = 0;
      a.handTargetOn = 0;
      a.upperAim = 0;
      a.seat = state === 'drive' || state === 'ride' || state === 'sit' ? seatName() : null;
      const loco = LOCO[state] !== undefined;
      const upperState = STATE_FLAGS[state] === 'upper';
      const moving = a.speed > 0.3;
      const turnStep = state === 'idle' ? smoothstep(0.7, 1.6, Math.abs(a.turnRate)) : 0;
      if (loco || (upperState && moving) || turnStep > 0) {
        if (turnStep > 0 && a.speed < 0.5) a.speed = 0.5 * turnStep + a.speed * (1 - turnStep);
        updateGait(a, pdt);
      } else if (a.gait.active > 0) {
        a.gait.active = 0;
        resetGait();
      }
      evalPose(state, stateTime, base);
      const seatHands = a.handTargetOn;
      if (upperState && moving) {
        // legs keep walking under an upper-body state
        evalPose('walk', stateTime, tmp);
        const w = smoothstep(0.3, 0.8, a.speed);
        for (let i = 0; i < NCH; i++) if (!UPPER_MASK[i]) base[i] += (tmp[i] - base[i]) * w;
        if (w > 0.5) base[C_LIK] = tmp[C_LIK];
      } else if (turnStep > 0) {
        evalPose('walk', stateTime, tmp);
        blendPose(base, base, tmp, turnStep * 0.9);
      }
      a.handTargetOn = seatHands;
      // upper-body layer (setUpper)
      if (upper && upper.w > 0.001) {
        const ex = a.expr;
        const prevOn = a.handTargetOn;
        a.handTargetOn = 0;
        evalPose(upper.name, upper.t, tmp);
        a.expr = ex || a.expr;
        blendMasked(base, tmp, upper.w, UPPER_MASK);
        a.handTargetOn = a.handTargetOn ? Math.max(prevOn, upper.w) : prevOn;
      }
      // one-shot
      if (os && osW > 0) {
        osBuf.fill(0);
        os.def.fn(osBuf, os.t, a);
        if (os.def.mask === 'add') for (let i = 0; i < NCH; i++) base[i] += osBuf[i] * osW;
        else {
          if (os.def.mask === 'upper') blendMasked(base, osBuf, osW, UPPER_MASK);
          else blendPose(base, base, osBuf, osW);
          // the one-shot owns the arms: fade hand IK (grips / wheel) out while it plays
          a.handTargetOn *= 1 - osW;
        }
      }
      // state cross-fade
      if (fade < 1) {
        fade = Math.min(1, fade + pdt / fadeTime);
        const k = fade * fade * (3 - 2 * fade);
        blendPose(cur, from, base, k);
        a.handTargetW = a.handTargetOn ? k : 0;
      } else {
        cur.set(base);
        a.handTargetW = 1;
      }
      // additive layers: recoil, look-at
      if (recoilX !== 0) {
        cur[C.chest] -= recoilX * 0.5;
        cur[C.upperArmR] -= recoilX * 1.2;
        cur[C.upperArmL] -= recoilX * 0.8;
        cur[C.head] -= recoilX * 0.3;
      }
      if (params.lookAt && level < 2) {
        rig.updateWorldMatrix(true, false);
        worldToRig(params.lookAt, _v);
        const hx = _v.x;
        const hy = _v.y - (P.headC[1] + cur[C_POS + 1]);
        const hz = _v.z - 0.05;
        const torsoYaw = cur[C.hips + 1] + cur[C.spine + 1] + cur[C.chest + 1];
        let yaw = Math.atan2(hx, hz) - torsoYaw;
        yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
        const pitch = Math.atan2(-hy, Math.hypot(hx, hz)) - (cur[C.spine] + cur[C.chest]) * 0.5;
        const ok = Math.abs(yaw) < 2.1 ? 1 : 0;
        look += (ok - look) * (1 - Math.exp(-pdt * 5));
        const ky = Math.max(-1.25, Math.min(1.25, yaw));
        const kp = Math.max(-0.5, Math.min(0.7, pitch));
        lookYaw += (ky - lookYaw) * (1 - Math.exp(-pdt * 8));
        lookPitch += (kp - lookPitch) * (1 - Math.exp(-pdt * 8));
      } else look += (0 - look) * (1 - Math.exp(-pdt * 4));
      if (look > 0.001) {
        const ny = (lookYaw - cur[C.neck + 1] - cur[C.head + 1]) * look;
        const np = (lookPitch - cur[C.neck] - cur[C.head]) * look * 0.7;
        cur[C.neck + 1] += ny * 0.4;
        cur[C.head + 1] += ny * 0.6;
        cur[C.neck] += np * 0.4;
        cur[C.head] += np * 0.6;
        if (Math.abs(lookYaw) > 0.9) cur[C.chest + 1] += (lookYaw - Math.sign(lookYaw) * 0.9) * 0.5 * look;
      }
      applyPose(level, pdt);
      stats.poses++;
      const ms = performance.now() - t0;
      stats.ms += ms;
      character.lastUpdateMs = ms;
    },

    /**
     * playOneShot(name, {onDone, duration, dir}) — plays an action once on top of the base state
     * (punch (combos), kick, throw, reload, wave, point, cheer, pickUp, openDoor, vault, getUp,
     * landRoll, land, jump, hit / hitFront / hitBack / hitLeft / hitRight, stagger, shoot, talk,
     * dance1 ...) then returns to it and calls onDone. Unknown names still call onDone.
     */
    playOneShot(name, op) {
      let def = ONESHOTS[name];
      if (!def && POSES[name] && STATE_SET.has(name)) def = { dur: 1.0, mask: STATE_FLAGS[name] === 'upper' ? 'upper' : 'full', fadeIn: 0.12, fadeOut: 0.2, fn: (p, t, ctx) => POSES[name](p, t, ctx) };
      if (!def) def = { dur: 0.25, mask: 'add', fadeIn: 0.05, fadeOut: 0.05, fn: () => {} };
      if (name === 'punch') {
        a.combo = clock - lastPunchEnd < 0.45 || (oneShot && oneShot.name === 'punch') ? a.combo + 1 : 0;
      }
      if (def.dirX !== undefined) {
        a.hitX = def.dirX;
        a.hitZ = def.dirZ;
      } else if (op && op.dir) setHitDir(op.dir);
      else if (name === 'hit') {
        a.hitX = 0;
        a.hitZ = -1;
      }
      oneShot = { name, def, t: 0, dur: op && op.duration > 0 ? op.duration : def.dur, onDone: op && op.onDone };
    },

    /** bone(name) → Object3D anchor ('head','chest','hips','handR','handL','footR','footL','spine','back', any rig bone name, 'root') */
    bone(name) {
      if (anchors[name]) return anchors[name];
      if (name === 'root') return group;
      const i = B[name];
      return i !== undefined ? bones[i] : group;
    },

    /** attach(obj, boneName) — parents an object to a bone anchor. */
    attach(obj, boneName) {
      if (obj) this.bone(boneName).add(obj);
    },

    /** detach(obj) — removes an attached object from the skeleton. */
    detach(obj) {
      if (obj && obj.parent) obj.parent.remove(obj);
    },

    /**
     * setIK(limb, target, weight=1) — 'handL'|'handR'|'footL'|'footR': world-space target
     * (Vector3 / Object3D, followed every frame) or null to release. Two-bone analytic IK with a
     * natural elbow / knee pole, faded in and out.
     */
    setIK(limb, target, weight) {
      const h = ik[limb];
      if (!h) return;
      h.target = target || null;
      h.w = weight === undefined ? 1 : Math.max(0, Math.min(1, Number(weight) || 0));
      if (target) rig.updateWorldMatrix(true, false);
    },

    /**
     * setUpper(name|null, weight=1) — upper-body layer over any base state (legs keep walking):
     * 'aim1h', 'aim2h', 'carry', 'phone', 'talk', 'smoke', 'point', 'wave', 'handsUp' ...
     */
    setUpper(name, weight) {
      if (!name || !POSES[name]) {
        if (upper) upper.target = 0;
        return;
      }
      const w = weight === undefined ? 1 : Math.max(0, Math.min(1, Number(weight) || 0));
      if (upper && upper.name === name) upper.target = w;
      else upper = { name, w: upper ? upper.w : 0, target: w, t: 0 };
    },

    /** recoil(strength=1) — additive weapon kick on the chest / arms (spring). */
    recoil(strength) {
      recoilV += 6 * (strength === undefined ? 1 : strength);
    },

    /**
     * setExpression(name|null, seconds?) — 'neutral' | 'smile' | 'shout' | 'angry' | 'pain' |
     * 'dead' (null → automatic expressions from the animation).
     */
    setExpression(name, seconds) {
      const map = { neutral: 0, smile: 1, happy: 1, shout: 2, scared: 2, surprised: 2, angry: 3, effort: 3, pain: 4, dead: 5, sleep: 5 };
      if (name === null || name === undefined || map[name] === undefined) {
        face.manual = null;
        return;
      }
      face.manual = map[name];
      face.manualT = seconds > 0 ? seconds : 0;
    },

    /** blink() — blinks now */
    blink() {
      face.blink = 0;
    },

    /** setOutfit(partial) — merges outfit slots ({top, bottom, shoes, hat, glasses, mask, bag, headphones, gloves}). */
    setOutfit(partial) {
      if (!partial || disposed) return;
      const prev = cloneAppearance(app);
      mergeOutfit(partial);
      refreshAppearance(prev);
    },

    /** setAppearance(partial) — merges {skin, hair, face, outfit, build, gender, age, height, preset+seed}. */
    setAppearance(partial) {
      if (!partial || disposed) return;
      const prev = cloneAppearance(app);
      if (partial.preset !== undefined || partial.seed !== undefined) {
        app = resolveAppearance(Object.assign({ seed: app.seed, preset: app.preset }, partial));
      } else {
        if (partial.skin !== undefined) app.skin = toHex(partial.skin, app.skin);
        if (partial.gender === 'm' || partial.gender === 'f') app.gender = partial.gender;
        if (partial.age === 'young' || partial.age === 'adult' || partial.age === 'old') app.age = partial.age;
        if (partial.build !== undefined) app.build = toBuild(partial.build) || app.build;
        if (partial.height > 1.3 && partial.height < 2.3) app.height = partial.height;
        if (partial.hair) {
          if (partial.hair.style && HAIR_STYLE_NAMES.includes(partial.hair.style)) app.hair.style = partial.hair.style;
          if (partial.hair.color !== undefined) app.hair.color = toHex(partial.hair.color, app.hair.color);
        }
        if (partial.face) Object.assign(app.face, partial.face);
        if (partial.outfit) mergeOutfit(partial.outfit);
      }
      refreshAppearance(prev);
    },

    /** getAppearance() → plain copy of the current appearance (round-trips through createCharacter). */
    getAppearance() {
      return cloneAppearance(app);
    },

    /** setLOD(level) — 0 full (face, fingers), 1 reduced, 2 far (lower update rate); null → automatic. */
    setLOD(level) {
      if (level === null || level === undefined || level === 'auto') {
        autoLod = true;
        return;
      }
      autoLod = false;
      setLodInternal(level);
    },

    /** lod → current LOD level. */
    get lod() {
      return lod;
    },

    setVisible(v) {
      visible = !!v;
      group.visible = visible;
    },

    /** ragdollPose(t) — blends towards the lying pose (t 0..1) immediately. */
    ragdollPose(t) {
      evalPose('lie', 1, base);
      blendPose(cur, cur, base, Math.max(0, Math.min(1, t)));
      applyPose(lod, 0);
    },

    /**
     * setPoseFromRagdoll({hips:{position, quaternion}}?) — places the body from a physics ragdoll
     * root (optional): the pose itself is the limp 'ragdoll' state.
     */
    setPoseFromRagdoll(data) {
      if (state !== 'ragdoll') this.setState('ragdoll', { fade: 0.1 });
      if (data && data.tumble !== undefined) a.tumble = data.tumble;
    },

    /** true while a one-shot animation is playing */
    get busy() {
      return !!oneShot;
    },

    /** current one-shot name or null */
    get oneShot() {
      return oneShot ? oneShot.name : null;
    },

    /** triangles of the current LOD geometry */
    get tris() {
      return geo ? geo.tris : 0;
    },

    /** debug: the SkinnedMesh / skeleton */
    mesh,
    skeleton,
    /** when true the pose is computed even off-screen / at LOD 2 every frame */
    alwaysUpdate: false,
    lastUpdateMs: 0,

    dispose() {
      if (disposed) return;
      disposed = true;
      oneShot = null;
      live.delete(character);
      if (group.parent) group.parent.remove(group);
      releaseGeometry(geo);
      releaseAtlas(atlas);
      geo = null;
      skeleton.dispose();
    },
  };

  function setHitDir(dir) {
    // world direction the blow travels → character local
    const x = Number(dir.x) || 0;
    const z = Number(dir.z !== undefined ? dir.z : dir.y) || 0;
    const l = Math.hypot(x, z);
    if (l < 1e-4) return;
    const yaw = group.rotation.y;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    a.hitX = (x * c - z * s) / l;
    a.hitZ = (x * s + z * c) / l;
  }

  // start in a valid pose
  evalPose('idle', 0, cur);
  applyPose(lod, 0);
  live.add(character);
  return character;
}

// ------------------------------------------------------------------------------------------------
// System
// ------------------------------------------------------------------------------------------------

export const characters = registerSystem({
  name: 'characters',
  order: 60,

  /** create(opts) → character (same as the exported createCharacter). */
  create: createCharacter,
  /** the module exports, also on G.characters (ARCHITECTURE §9) */
  createCharacter,
  CHARACTER_PRESETS,
  CHARACTER_STATES,
  /** appearance presets by name (= CHARACTER_PRESETS) */
  presets: CHARACTER_PRESETS,
  /** every accepted animation state name (= CHARACTER_STATES) */
  states: CHARACTER_STATES,
  /** one-shot action names accepted by playOneShot */
  oneShots: Object.keys(ONESHOTS),
  /** preset names suitable for random civilians */
  civilianPresets: CIVILIAN_PRESETS,
  /** seat types for drive / ride / sit (setParams({seat})) */
  seats: Object.keys(SEATS),
  /** outfit catalogs (type names per slot) */
  catalog: {
    top: Object.keys(TOPS), bottom: Object.keys(BOTTOMS), shoes: Object.keys(SHOES), hair: HAIR_STYLE_NAMES,
    hat: Object.keys(HATS), glasses: Object.keys(GLASSES), mask: Object.keys(MASKS), bag: Object.keys(BAGS),
  },
  /**
   * presetFor({district, wealth, hour, biome, beach}, rngOrSeed) → preset name for an ambient
   * civilian (weighted by district type, wealth, hour and biome).
   */
  presetFor,
  /** resolveAppearance(opts) → the full appearance createCharacter would build (no meshes) */
  resolveAppearance,

  /** live character count */
  get count() {
    return live.size;
  },

  /** stats() → {live, geometry cache, atlas cache, avg update ms} */
  stats() {
    return {
      live: live.size,
      geometry: geometryCacheStats(),
      atlas: atlasCacheStats(),
      poses: stats.poses,
      skipped: stats.skipped,
      avgMs: stats.poses ? Math.round((stats.ms / stats.poses) * 10000) / 10000 : 0,
    };
  },

  init() {
    if (G.debug && G.debug.register) {
      G.debug.register('charStudio', studio);
      G.debug.register('charStudioClear', studioClear);
      G.debug.register('charFootSlide', footSlide);
    }
  },
});

// ------------------------------------------------------------------------------------------------
// Debug: isolated studio scene for screenshots, foot-slide measurement
// ------------------------------------------------------------------------------------------------

let STUDIO = null;

/**
 * G.debug.charStudio({chars:[{preset, seed, x, z, yaw, state, t, oneShot, oneShotT, lod, params,
 * appearance, ik}], cam:{pos:[x,y,z], target:[x,y,z], fov}, ground, bg}) → info. Renders through
 * G.renderer.setOverride (call charStudioClear() to restore).
 */
function studio(spec) {
  const s = spec || {};
  studioClear();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(s.bg !== undefined ? s.bg : 0x9fb4c8);
  if (G.renderer && G.renderer.getDefaultEnvironment) scene.environment = G.renderer.getDefaultEnvironment();
  const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x5a5048, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2e0, 2.4);
  sun.position.set(3, 6, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -8;
  sun.shadow.camera.right = 8;
  sun.shadow.camera.top = 8;
  sun.shadow.camera.bottom = -8;
  scene.add(sun);
  scene.add(sun.target);
  if (s.ground !== false) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: s.groundColor !== undefined ? s.groundColor : 0x8a8a84, roughness: 0.9 }));
    g.rotation.x = -PI / 2;
    g.receiveShadow = true;
    scene.add(g);
  }
  const cam = new THREE.PerspectiveCamera((s.cam && s.cam.fov) || 35, 1, 0.05, 200);
  const cp = (s.cam && s.cam.pos) || [0, 1.2, 6];
  const ct = (s.cam && s.cam.target) || [0, 0.95, 0];
  cam.position.set(cp[0], cp[1], cp[2]);
  cam.lookAt(ct[0], ct[1], ct[2]);
  const chars = [];
  const info = [];
  for (const c of s.chars || []) {
    const ch = createCharacter(Object.assign({ seed: c.seed !== undefined ? c.seed : 1, preset: c.preset }, c.appearance || {}, { lod: c.lod !== undefined ? c.lod : 0 }));
    ch.alwaysUpdate = true;
    ch.group.position.set(c.x || 0, c.y || 0, c.z || 0);
    ch.group.rotation.y = c.yaw || 0;
    if (c.parent === 'prev' && chars.length) chars[chars.length - 1].group.add(ch.group);
    else scene.add(ch.group);
    if (c.params) ch.setParams(c.params);
    if (c.state) ch.setState(c.state, { fade: 0 });
    if (c.expression) ch.setExpression(c.expression);
    if (c.upper) ch.setUpper(c.upper);
    const T = c.t !== undefined ? c.t : 0.6;
    const vel = c.walk || 0;
    const steps = Math.round(T * 60);
    for (let i = 0; i < steps; i++) {
      if (c.oneShot && i === Math.max(0, steps - Math.round((c.oneShotT || 0.3) * 60))) ch.playOneShot(c.oneShot, c.oneShotOpts || {});
      if (vel) {
        // forward, or sideways to the character's right with `strafe`
        const yw = ch.group.rotation.y;
        ch.group.position.x += (c.strafe ? -Math.cos(yw) : Math.sin(yw)) * vel / 60;
        ch.group.position.z += (c.strafe ? Math.sin(yw) : Math.cos(yw)) * vel / 60;
      }
      ch.update(1 / 60);
    }
    if (c.reset) ch.group.position.set(c.x || 0, c.y || 0, c.z || 0);
    chars.push(ch);
    info.push({ preset: c.preset, tris: ch.tris, lod: ch.lod, ms: Math.round(ch.lastUpdateMs * 1000) / 1000 });
  }
  // real vehicle models with seated riders: {id, x, y, z, yaw, seed, riders:[{preset, seed, seat, state}]}
  const models = [];
  for (const vs of s.vehicles || []) {
    if (!G.vehicleModels || !G.vehicleModels.create) break;
    const def = (G.vehicles && G.vehicles.defs && G.vehicles.defs[vs.id]) || {};
    const model = G.vehicleModels.create(vs.id, { seed: vs.seed || 1 });
    model.group.position.set(vs.x || 0, vs.y || 0, vs.z || 0);
    model.group.rotation.y = vs.yaw || 0;
    scene.add(model.group);
    models.push(model);
    for (const r of vs.riders || []) {
      const idx = r.seat | 0;
      const seat = model.seats[idx];
      if (!seat) continue;
      const ch = createCharacter({ seed: r.seed !== undefined ? r.seed : 1, preset: r.preset, lod: 0 });
      ch.alwaysUpdate = true;
      model.group.add(ch.group);
      ch.group.position.copy(seat.pos);
      const ride = def.class === 'bike' || def.class === 'bicycle' || (def.flags && def.flags.ride);
      const st = r.state || (ride ? 'ride' : idx === 0 ? 'drive' : 'sit');
      ch.setParams({ seat: seatFor({ def }, st, idx), speed: r.speed || 0, turn: r.turn || 0 });
      ch.setState(st, { fade: 0 });
      for (let i = 0; i < 40; i++) ch.update(1 / 60);
      chars.push(ch);
      info.push({ preset: r.preset, vehicle: vs.id, seat: seatFor({ def }, st, idx), tris: ch.tris });
    }
  }
  if (G.renderer && G.renderer.setOverride) G.renderer.setOverride(scene, cam);
  const uiRoot = typeof document !== 'undefined' ? document.getElementById('ui') : null;
  if (uiRoot && s.ui !== true) uiRoot.style.visibility = 'hidden';
  STUDIO = { scene, cam, chars, uiRoot, models };
  return { chars: info, stats: characters.stats() };
}

function studioClear() {
  if (!STUDIO) return;
  for (const ch of STUDIO.chars) ch.dispose();
  if (G.renderer && G.renderer.setOverride) G.renderer.setOverride(null, null);
  if (STUDIO.uiRoot) STUDIO.uiRoot.style.visibility = '';
  for (const m of STUDIO.models) {
    STUDIO.scene.remove(m.group);
    if (m.dispose) m.dispose();
  }
  STUDIO.scene.traverse((o) => {
    if (o.isMesh && !o.isSkinnedMesh) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
  STUDIO = null;
}

/**
 * G.debug.charFootSlide({speed, seconds, preset, turn, strafe}) → {maxSlide, meanSlide, stances}:
 * moves a character at `speed` and measures how far the planted feet drift (metres per stance).
 */
function footSlide(spec) {
  const s = spec || {};
  const ch = createCharacter({ preset: s.preset || 'civilian_m', seed: s.seed || 4, lod: 0 });
  ch.alwaysUpdate = true;
  const scene = new THREE.Scene();
  scene.add(ch.group);
  const v = s.speed || 1.4;
  ch.setState(v > 5.5 ? 'sprint' : v > 3 ? 'run' : 'walk', { fade: 0 });
  const dt = 1 / 60;
  const n = Math.round((s.seconds || 4) * 60);
  const res = { stances: 0, maxSlide: 0, meanSlide: 0, minY: 9, samples: 0 };
  const feet = [ch.bone('footL'), ch.bone('footR')];
  const st = [null, null];
  const p = new THREE.Vector3();
  let sum = 0;
  let yaw = 0;
  for (let i = 0; i < n; i++) {
    yaw += (s.turn || 0) * dt;
    ch.group.rotation.y = yaw;
    const mx = Math.sin(yaw) * v * dt;
    const mz = Math.cos(yaw) * v * dt;
    const sx = s.strafe ? Math.cos(yaw) * s.strafe * dt : 0;
    const sz = s.strafe ? -Math.sin(yaw) * s.strafe * dt : 0;
    ch.group.position.x += mx + sx;
    ch.group.position.z += mz + sz;
    ch.update(dt);
    scene.updateMatrixWorld(true);
    if (i < 60) continue;
    for (let k = 0; k < 2; k++) {
      feet[k].getWorldPosition(p);
      res.minY = Math.min(res.minY, p.y);
      const planted = p.y < 0.035;
      if (planted) {
        if (!st[k]) st[k] = { x: p.x, z: p.z, max: 0 };
        else st[k].max = Math.max(st[k].max, Math.hypot(p.x - st[k].x, p.z - st[k].z));
      } else if (st[k]) {
        res.stances++;
        sum += st[k].max;
        res.maxSlide = Math.max(res.maxSlide, st[k].max);
        st[k] = null;
      }
    }
    res.samples++;
  }
  res.meanSlide = res.stances ? sum / res.stances : 0;
  ch.dispose();
  return res;
}

export default characters;
