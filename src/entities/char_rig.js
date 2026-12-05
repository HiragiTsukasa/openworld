// MUGEN CITY — character rig definition: bone list, body proportions (1.75 m reference skeleton,
// scaled per character by height / 1.75), animation channel layout. Pure data / math (no G).
//
// Space: character space, Y up, facing +Z, the character's LEFT side is +X, feet at y = 0.
// The bind pose is an A-pose (arms abducted ARM_BIND rad); animation channel value 0 on the
// upper arms means "hanging straight down" (character.js applies the bind offset).

export const REF_HEIGHT = 1.75;
export const ARM_BIND = 0.3; // A-pose abduction of the bind pose (rad)

/** bone names in skeleton order (index = bone id used by the skin weights) */
export const BONES = [
  'root', 'hips', 'spine', 'chest', 'neck', 'head',
  'clavicleL', 'upperArmL', 'lowerArmL', 'handL', 'fingersL', 'fingertipsL',
  'clavicleR', 'upperArmR', 'lowerArmR', 'handR', 'fingersR', 'fingertipsR',
  'upperLegL', 'lowerLegL', 'footL', 'toesL',
  'upperLegR', 'lowerLegR', 'footR', 'toesR',
  'shoulderTwL', 'elbowL', 'wristL', 'shoulderTwR', 'elbowR', 'wristR',
  'hipTwL', 'kneeL', 'hipTwR', 'kneeR',
  'lids', 'mouthSmile', 'mouthOpen', 'mouthGrim', 'hairTail',
];
export const B = {};
BONES.forEach((n, i) => (B[n] = i));

/** parent of every bone (by name) */
export const PARENT = {
  root: null, hips: 'root', spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  clavicleL: 'chest', upperArmL: 'clavicleL', lowerArmL: 'upperArmL', handL: 'lowerArmL', fingersL: 'handL', fingertipsL: 'fingersL',
  clavicleR: 'chest', upperArmR: 'clavicleR', lowerArmR: 'upperArmR', handR: 'lowerArmR', fingersR: 'handR', fingertipsR: 'fingersR',
  upperLegL: 'hips', lowerLegL: 'upperLegL', footL: 'lowerLegL', toesL: 'footL',
  upperLegR: 'hips', lowerLegR: 'upperLegR', footR: 'lowerLegR', toesR: 'footR',
  shoulderTwL: 'clavicleL', elbowL: 'upperArmL', wristL: 'lowerArmL',
  shoulderTwR: 'clavicleR', elbowR: 'upperArmR', wristR: 'lowerArmR',
  hipTwL: 'hips', kneeL: 'upperLegL', hipTwR: 'hips', kneeR: 'upperLegR',
  lids: 'head', mouthSmile: 'head', mouthOpen: 'head', mouthGrim: 'head', hairTail: 'head',
};

/** helper bones: [helper, driver bone, fraction of the driver's local rotation] */
export const HELPERS = [
  ['shoulderTwL', 'upperArmL', 0.5], ['elbowL', 'lowerArmL', 0.5], ['wristL', 'handL', 0.5],
  ['shoulderTwR', 'upperArmR', 0.5], ['elbowR', 'lowerArmR', 0.5], ['wristR', 'handR', 0.5],
  ['hipTwL', 'upperLegL', 0.5], ['kneeL', 'lowerLegL', 0.5], ['hipTwR', 'upperLegR', 0.5], ['kneeR', 'lowerLegR', 0.5],
];

// ------------------------------------------------------------------------------------------------
// Animation channels: Euler triplets per animated bone + hips offset
// ------------------------------------------------------------------------------------------------

export const CH_BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'clavicleL', 'upperArmL', 'lowerArmL', 'handL', 'fingersL',
  'clavicleR', 'upperArmR', 'lowerArmR', 'handR', 'fingersR',
  'upperLegL', 'lowerLegL', 'footL', 'toesL',
  'upperLegR', 'lowerLegR', 'footR', 'toesR',
];
/** channel offset (×3) per animated bone name */
export const C = {};
CH_BONES.forEach((n, i) => (C[n] = i * 3));
export const C_POS = CH_BONES.length * 3; // hips translation offset x, y, z (m, reference scale)
/** leg IK targets: ankle position (character space, reference scale) + foot pitch, per leg */
export const C_FL = C_POS + 3;
export const C_FR = C_FL + 4;
/** leg IK weight (0 = use the leg angle channels, 1 = solve the legs to the targets) */
export const C_LIK = C_FR + 4;
export const NCH = C_LIK + 1;

/** Euler order per animated bone (see char_anim.js conventions) */
export const EULER_ORDER = {
  hips: 'YXZ', spine: 'YXZ', chest: 'YXZ', neck: 'YXZ', head: 'YXZ',
  clavicleL: 'XYZ', clavicleR: 'XYZ',
  upperArmL: 'XZY', upperArmR: 'XZY', lowerArmL: 'XZY', lowerArmR: 'XZY', handL: 'XZY', handR: 'XZY',
  fingersL: 'XYZ', fingersR: 'XYZ',
  upperLegL: 'XZY', upperLegR: 'XZY', lowerLegL: 'XZY', lowerLegR: 'XZY',
  footL: 'YXZ', footR: 'YXZ', toesL: 'XYZ', toesR: 'XYZ',
};

/** masks: channel ranges belonging to the upper body (spine up + arms) */
export const UPPER_BONES = ['spine', 'chest', 'neck', 'head', 'clavicleL', 'upperArmL', 'lowerArmL', 'handL', 'fingersL', 'clavicleR', 'upperArmR', 'lowerArmR', 'handR', 'fingersR'];
export const ARM_BONES_L = ['clavicleL', 'upperArmL', 'lowerArmL', 'handL', 'fingersL'];
export const ARM_BONES_R = ['clavicleR', 'upperArmR', 'lowerArmR', 'handR', 'fingersR'];

// ------------------------------------------------------------------------------------------------
// Proportions
// ------------------------------------------------------------------------------------------------

const BUILD_MUL = {
  //        torso width, depth, limbs, belly, chest, shoulders, neck, hips(f)
  slim: { w: 0.9, d: 0.9, limb: 0.86, belly: 0, chest: 0.94, sh: 0.97, neck: 0.92, hip: 0.95 },
  average: { w: 1, d: 1, limb: 1, belly: 0.004, chest: 1, sh: 1, neck: 1, hip: 1 },
  heavy: { w: 1.14, d: 1.18, limb: 1.17, belly: 0.05, chest: 1.06, sh: 1.03, neck: 1.18, hip: 1.1 },
  muscular: { w: 1.07, d: 1.08, limb: 1.2, belly: 0, chest: 1.12, sh: 1.08, neck: 1.2, hip: 1.0 },
};

/**
 * profile(gender, build, age) → proportions of the 1.75 m reference body (metres):
 * joint positions and shape multipliers shared by the skeleton and the mesh generator.
 */
export function profile(gender, build, age) {
  const f = gender === 'f';
  const m = BUILD_MUL[build] || BUILD_MUL.average;
  const P = {
    female: f,
    build,
    old: age === 'old',
    mul: m,
    hipY: f ? 0.912 : 0.918,
    hipX: (f ? 0.093 : 0.089) * (f ? m.hip : 1) * (build === 'heavy' ? 1.06 : 1),
    kneeY: f ? 0.492 : 0.495,
    ankleY: 0.078,
    shX: (f ? 0.162 : 0.18) * m.sh,
    shY: f ? 1.398 : 1.406,
    upperArm: f ? 0.272 : 0.287,
    foreArm: f ? 0.238 : 0.252,
    hand: f ? 0.165 : 0.18,
    chestY: 1.225,
    spineY: 1.06,
    neckY: f ? 1.462 : 1.468,
    headY: f ? 1.562 : 1.568,
    // head
    headC: [0, f ? 1.652 : 1.648, 0.012],
    headR: f ? [0.075, 0.113, 0.093] : [0.079, 0.117, 0.098],
    headScale: f ? 1.05 : 1.0,
  };
  P.headR = P.headR.map((r) => r * P.headScale);
  P.headC[1] = P.headY + (P.headC[1] - P.headY) * P.headScale;
  return P;
}

/** armDir(side) → unit vector of the bind-pose arm (side +1 = left / +X). */
export function armDir(side, out) {
  out[0] = side * Math.sin(ARM_BIND);
  out[1] = -Math.cos(ARM_BIND);
  out[2] = 0;
  return out;
}

/**
 * bindPositions(P) → {boneName: [x, y, z]} world-space (character space) bind positions of every
 * bone for the reference height. Face bones are filled by the mesh generator (char_geo.js
 * `faceAnchors`).
 */
export function bindPositions(P, face) {
  const pos = {};
  const d = [0, 0, 0];
  pos.root = [0, 0, 0];
  pos.hips = [0, P.hipY + 0.045, 0];
  pos.spine = [0, P.spineY, -0.01];
  pos.chest = [0, P.chestY, -0.018];
  pos.neck = [0, P.neckY, -0.028];
  pos.head = [0, P.headY, -0.012];
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R';
    armDir(s, d);
    const sh = [s * P.shX, P.shY, -0.018];
    pos['clavicle' + L] = [s * 0.022, P.shY + 0.012, 0.008];
    pos['upperArm' + L] = sh;
    pos['shoulderTw' + L] = sh.slice();
    const el = [sh[0] + d[0] * P.upperArm, sh[1] + d[1] * P.upperArm, sh[2]];
    pos['lowerArm' + L] = el;
    pos['elbow' + L] = el.slice();
    const wr = [el[0] + d[0] * P.foreArm, el[1] + d[1] * P.foreArm, el[2]];
    pos['hand' + L] = wr;
    pos['wrist' + L] = wr.slice();
    const kn = P.hand * 0.5;
    pos['fingers' + L] = [wr[0] + d[0] * kn, wr[1] + d[1] * kn, wr[2] + 0.004];
    pos['fingertips' + L] = [wr[0] + d[0] * (kn + P.hand * 0.24), wr[1] + d[1] * (kn + P.hand * 0.24), wr[2] + 0.004];
    const hx = s * P.hipX;
    pos['upperLeg' + L] = [hx, P.hipY, 0.004];
    pos['hipTw' + L] = [hx, P.hipY, 0.004];
    pos['lowerLeg' + L] = [hx + s * 0.004, P.kneeY, 0.008];
    pos['knee' + L] = [hx + s * 0.004, P.kneeY, 0.008];
    pos['foot' + L] = [hx + s * 0.008, P.ankleY, -0.004];
    pos['toes' + L] = [hx + s * 0.014, 0.024, 0.128];
  }
  const f = face || {};
  pos.lids = f.lids || [0, P.headC[1] + 0.006, 0.08];
  pos.mouthSmile = f.mouth || [0, P.headC[1] - 0.08, 0.085];
  pos.mouthOpen = pos.mouthSmile.slice();
  pos.mouthGrim = pos.mouthSmile.slice();
  pos.hairTail = f.tail || [0, P.headC[1] + 0.02, -0.1];
  return pos;
}
