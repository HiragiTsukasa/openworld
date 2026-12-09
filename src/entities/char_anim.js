// MUGEN CITY — procedural pose library for characters (allocation-free).
//
// Pose functions fill a channel array (char_rig.js layout, pre-zeroed) for time `t` (seconds in
// the state) and the animation context `a` (see character.js). Conventions (character space,
// facing +Z, left = +X), all angles in radians:
//   hips / spine / chest / neck / head (Euler YXZ): x + = bend forward / look down, y + = turn
//     to the character's left, z + = tilt towards the character's right.
//   arms (XZY): x + = swing back, - = raise forward; z = abduction (out, mirrored per side);
//     y = twist (external +); lower arm: elbow bend (+ = flex); fingers: curl 0 (open) .. 1.6 (fist)
//   legs (XZY): x + = swing back, - = lift forward; z = abduction; knee + = bend; foot + = toes down
//   C_POS: hips offset (m, 1.75 m reference); C_FL / C_FR: ankle IK targets + foot pitch, C_LIK
//   blends between the angle channels (0) and the IK solution (1).

import { C, C_POS, C_FL, C_FR, C_LIK } from './char_rig.js';

const PI = Math.PI;
const SIDES = [1, -1];
const TAU = PI * 2;
const sin = Math.sin;
const cos = Math.cos;

export function sat(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
export function smoothstep(a, b, x) {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}
/** 0 → 1 → 0 bump over [a, b] */
function bump(t, a, b) {
  if (t <= a || t >= b) return 0;
  return sin(((t - a) / (b - a)) * PI);
}
/** eased 0..1 ramp over [a, b] */
function ramp(t, a, b) {
  return smoothstep(a, b, t);
}
/** cheap smooth noise in [-1, 1] */
export function noise1(x) {
  return (sin(x * 1.3) * 0.5 + sin(x * 2.17 + 1.3) * 0.3 + sin(x * 4.1 + 2.1) * 0.2);
}

function set3(p, o, x, y, z) {
  p[o] = x;
  p[o + 1] = y;
  p[o + 2] = z;
}
function add3(p, o, x, y, z) {
  p[o] += x;
  p[o + 1] += y;
  p[o + 2] += z;
}

/** arm(p, side(+1 L, -1 R), pitch, abd, twist, elbow, curl, wristX, wristZ, foreTwist) */
export function arm(p, s, pitch, abd, twist, elbow, curl, wx, wz, ft) {
  const L = s > 0;
  set3(p, L ? C.upperArmL : C.upperArmR, pitch, s * (twist || 0), s * abd);
  set3(p, L ? C.lowerArmL : C.lowerArmR, -elbow, s * (ft || 0), 0);
  set3(p, L ? C.handL : C.handR, wx || 0, 0, s * (wz || 0));
  p[L ? C.fingersL : C.fingersR] = curl === undefined ? 0.35 : curl;
}
/** clavicle(p, side, raise(+up), forward(+)) */
function clav(p, s, up, fwd) {
  set3(p, s > 0 ? C.clavicleL : C.clavicleR, 0, -s * (fwd || 0), s * (up || 0));
}
/** leg(p, side, pitch, abd, twist, knee, foot, toe) — FK leg channels */
export function leg(p, s, pitch, abd, twist, knee, foot, toe) {
  const L = s > 0;
  set3(p, L ? C.upperLegL : C.upperLegR, pitch, s * (twist || 0), s * (abd || 0));
  set3(p, L ? C.lowerLegL : C.lowerLegR, knee, 0, 0);
  set3(p, L ? C.footL : C.footR, foot || 0, 0, 0);
  p[L ? C.toesL : C.toesR] = toe || 0;
}
function spine(p, pitch, yaw, roll) {
  set3(p, C.spine, pitch * 0.5, yaw * 0.5, roll * 0.5);
  set3(p, C.chest, pitch * 0.5, yaw * 0.5, roll * 0.5);
}
function head(p, pitch, yaw, roll) {
  set3(p, C.neck, pitch * 0.4, yaw * 0.4, roll * 0.4);
  set3(p, C.head, pitch * 0.6, yaw * 0.6, roll * 0.6);
}
function hips(p, pitch, yaw, roll) {
  set3(p, C.hips, pitch, yaw, roll);
}
function hipPos(p, x, y, z) {
  p[C_POS] = x;
  p[C_POS + 1] = y;
  p[C_POS + 2] = z;
}
/** foot IK target (ankle, character space) for a side */
function foot(p, s, x, y, z, pitch) {
  const o = s > 0 ? C_FL : C_FR;
  p[o] = x;
  p[o + 1] = y;
  p[o + 2] = z;
  p[o + 3] = pitch || 0;
}
/** standing feet at rest (IK on), `spread` extra half-width, z offsets per foot */
function stand(p, a, spread, zl, zr, pl, pr) {
  const P = a.P;
  const sp = spread || 0;
  foot(p, 1, P.hipX + 0.014 + sp, P.ankleY, (zl || 0) - 0.004, pl || 0);
  foot(p, -1, -P.hipX - 0.014 - sp, P.ankleY, (zr || 0) - 0.004, pr || 0);
  p[C_LIK] = 1;
}
/** ankle position for a footprint (flat-foot ankle point x, z) with roll pivots (heel / ball) */
function footprint(p, s, x, z, lift, pitch, a) {
  const P = a.P;
  let ax;
  let ay;
  let az;
  if (pitch >= 0) {
    // pivot on the ball (0.132 in front of the ankle, on the ground)
    const by = 0;
    const bz = z + 0.132;
    const c = cos(pitch);
    const sn = sin(pitch);
    ay = by + P.ankleY * c + 0.132 * sn;
    az = bz + P.ankleY * sn - 0.132 * c;
  } else {
    // pivot on the heel (0.058 behind the ankle)
    const hz = z - 0.058;
    const c = cos(pitch);
    const sn = sin(pitch);
    ay = P.ankleY * c - 0.058 * sn;
    az = hz + P.ankleY * sn + 0.058 * c;
  }
  ax = x;
  foot(p, s, ax, ay + lift, az, pitch);
}

// ------------------------------------------------------------------------------------------------
// Gait (locomotion): per-leg state integrated once per frame by updateGait(), read by gaitPose()
// ------------------------------------------------------------------------------------------------

export function makeGait() {
  return {
    phase: 0,
    x: new Float32Array(2),
    z: new Float32Array(2),
    sx: new Float32Array(2),
    sz: new Float32Array(2),
    lift: new Float32Array(2),
    pitch: new Float32Array(2),
    toe: new Float32Array(2),
    st: new Uint8Array([1, 1]),
    u: new Float32Array(2),
    cadence: 1,
    duty: 0.6,
    stride: 0,
    active: 0,
  };
}

/**
 * updateGait(a, dt) — advances the stride phase from the actual (reference-scale) velocity and
 * integrates planted feet so they never slide (also counter-rotates them when the body turns).
 */
export function updateGait(a, dt) {
  const g = a.gait;
  const v = a.speed;
  const run = a.runBlend;
  const crouch = a.crouchK;
  const lat = Math.abs(a.moveX);
  let f = lerp(0.62 + 0.25 * v, 1.25 + 0.11 * v, run);
  // side steps are short and quick
  f *= 1 + 1.1 * lat + 0.35 * crouch;
  f = Math.min(f, 2.4);
  const beta = lerp(0.62, 0.37, run);
  g.cadence = f;
  g.duty = beta;
  const moving = v > 0.06;
  let swinging = false;
  for (let i = 0; i < 2; i++) if (!g.st[i]) swinging = true;
  if (moving) g.phase += f * dt;
  else if (swinging) g.phase += Math.max(1.1, f) * dt; // finish the step when stopping
  g.phase -= Math.floor(g.phase);
  g.active = moving ? Math.min(1, g.active + dt * 4) : Math.max(0, g.active - dt * 3);
  const S = moving ? (v * beta) / f : 0;
  g.stride = S;
  const dx = a.moveX;
  const dz = a.moveZ;
  const vx = a.velX;
  const vz = a.velZ;
  // turning: rotate planted feet opposite to the body yaw change
  const dpsi = a.turnRate * dt;
  const cs = cos(-dpsi);
  const sn = sin(-dpsi);
  for (let i = 0; i < 2; i++) {
    const ph = (g.phase + i * 0.5) % 1;
    const side = i === 0 ? 1 : -1;
    const rx = side * (a.P.hipX + 0.014 + 0.1 * lat);
    if (ph < beta) {
      const tau = ph / beta;
      if (!g.st[i]) {
        // heel strike: plant at the predicted landing spot
        g.st[i] = 1;
        g.x[i] = dx * S * 0.5;
        g.z[i] = dz * S * 0.5;
      } else {
        g.x[i] -= vx * dt;
        g.z[i] -= vz * dt;
        if (dpsi) {
          const px = g.x[i] + rx;
          const pz = g.z[i];
          g.x[i] = px * cs + pz * sn - rx;
          g.z[i] = -px * sn + pz * cs;
        }
      }
      g.lift[i] = 0;
      g.u[i] = tau;
      const fwd = dz >= -0.2 ? 1 : -0.6;
      // heel strike → flat → heel off (forefoot strike when running)
      const strike = lerp(-0.24, 0.12, run) * fwd;
      const off = lerp(0.5, 0.78, run) * Math.min(1, v / 1.2) * (fwd > 0 ? 1 : 0.4);
      g.pitch[i] = tau < 0.18 ? strike * (1 - tau / 0.18) : tau > 0.55 ? off * smoothstep(0.55, 1, tau) : 0;
      g.toe[i] = -g.pitch[i] * 0.9 * (tau > 0.55 ? 1 : 0);
    } else {
      if (g.st[i]) {
        g.st[i] = 0;
        g.sx[i] = g.x[i];
        g.sz[i] = g.z[i];
      }
      const u = (ph - beta) / (1 - beta);
      g.u[i] = u;
      // running swing: the heel kicks up behind before the knee drives forward
      const ue = lerp(u, Math.pow(u, 1.5), run);
      const e = ue * ue * (3 - 2 * ue);
      g.x[i] = lerp(g.sx[i], dx * S * 0.5, e);
      g.z[i] = lerp(g.sz[i], dz * S * 0.5, e);
      const h = moving ? lerp(0.06 + 0.02 * Math.min(1, v), 0.16 + 0.05 * Math.min(v, 6), run) * (1 - crouch * 0.4) : 0.05;
      g.lift[i] = h * Math.pow(sin(PI * Math.pow(u, lerp(1, 0.7, run))), 1.2);
      const off = lerp(0.5, 0.78, run) * Math.min(1, v / 1.2);
      g.pitch[i] = lerp(off, -0.12, smoothstep(0, 0.75, u)) * (moving ? 1 : 0.3);
      g.toe[i] = 0;
    }
  }
}

/** locomotion pose (walk / run / sprint / crouchWalk / flee / carry / push) from the gait state */
export function gaitPose(p, a, style) {
  const g = a.gait;
  const P = a.P;
  const run = a.runBlend;
  const v = a.speed;
  const ph = g.phase;
  const beta = g.duty;
  const act = g.active;
  const fwd = Math.max(0, a.moveZ);
  const lat = a.moveX;
  const crouch = style === 1 ? 1 : a.crouchK;
  const sprint = style === 2 ? 1 : a.sprintK;
  const w = TAU * ph;
  // feet (side steps never cross: the swinging foot keeps a gap to the planted one)
  const rw = P.hipX + 0.014 + 0.1 * Math.abs(lat);
  let xl = rw + g.x[0];
  let xr = -rw + g.x[1];
  const gap = 0.11;
  if (xl - xr < gap) {
    if (!g.st[0] && g.st[1]) xl = xr + gap;
    else if (!g.st[1] && g.st[0]) xr = xl - gap;
    else {
      const m = (xl + xr) * 0.5;
      xl = m + gap * 0.5;
      xr = m - gap * 0.5;
    }
  }
  footprint(p, 1, xl, g.z[0] - 0.004, g.lift[0], g.pitch[0], a);
  footprint(p, -1, xr, g.z[1] - 0.004, g.lift[1], g.pitch[1], a);
  p[C_LIK] = 1;
  set3(p, C.toesL, g.toe[0], 0, 0);
  set3(p, C.toesR, g.toe[1], 0, 0);
  // pelvis: bob (walk: high at mid-stance, run: low at mid-stance), sway, yaw, roll
  const m = TAU * 2 * (ph - beta * 0.5);
  const walkBob = 0.016 * Math.min(1, v / 1.4) * cos(m);
  const runBob = -0.03 * cos(m) * Math.min(1, v / 3);
  const bob = lerp(walkBob, runBob, run) * act;
  const sway = lerp(0.022, 0.008, run) * cos(TAU * (ph - beta * 0.5)) * act * (1 - Math.abs(lat) * 0.6);
  const baseDrop = lerp(0.018, 0.05 + 0.015 * sprint, run) * act + crouch * 0.3;
  hipPos(p, sway, bob - baseDrop, 0);
  const yawA = lerp(0.11, 0.16, run) * act * (0.4 + 0.6 * fwd);
  const pyaw = -yawA * cos(w);
  const roll = lerp(0.05, 0.025, run) * cos(TAU * (ph - beta * 0.5)) * act;
  // strafe: hips point partly towards the movement
  const strafeYaw = Math.max(-0.55, Math.min(0.55, Math.atan2(lat, Math.abs(a.moveZ) + 0.001) * 0.45)) * (a.moveZ < -0.2 ? -1 : 1) * act;
  const lean = lerp(0.035, 0.13, run) + 0.12 * sprint + crouch * 0.38 + Math.max(-0.12, Math.min(0.18, a.accel * 0.03));
  const turnLean = Math.max(-0.35, Math.min(0.35, -a.turnRate * v * 0.045));
  hips(p, lean * 0.45 - lerp(0.0, 0.04, run), pyaw + strafeYaw, roll + turnLean);
  // spine: counter-rotate the shoulders, keep the chest facing forward while strafing
  spine(p, lean * 0.6 + 0.02, -pyaw * 1.4 - strafeYaw, -roll * 0.6 - turnLean * 0.3);
  head(p, -lean * 0.55 - 0.02 * run, -pyaw * 0.35, -turnLean * 0.4);
  // arms swing opposite to the legs, lagging slightly
  const aw = TAU * (ph - 0.04);
  const ampFwd = 0.4 + 0.6 * fwd;
  const armAmp = lerp(0.3 + 0.12 * Math.min(1, v / 1.6), 0.62 + 0.2 * Math.min(1, (v - 3) / 4), run) * (1 + 0.25 * sprint) * act * ampFwd;
  for (const s of SIDES) {
    const c = s * cos(aw);
    const swing = armAmp * c;
    const elb = lerp(0.22 + 0.22 * sat(-c) * Math.min(1, v), 1.35 + 0.28 * sat(-c) - 0.18 * sat(c), run) + sprint * 0.1;
    arm(p, s, swing + lerp(0.02, -0.08, run), lerp(0.11, 0.2, run) + crouch * 0.1, lerp(0.05, 0.22, run), elb, lerp(0.45, 1.25, run), 0, lerp(0.05, -0.1, run), lerp(0, 0.3, run));
    clav(p, s, 0.03 * run * sat(-c), 0.04 * swing);
  }
}

// ------------------------------------------------------------------------------------------------
// Idle & standing helpers
// ------------------------------------------------------------------------------------------------

/** natural standing idle with breathing, weight shift and small head motion */
function idleBody(p, t, a, armsK) {
  const P = a.P;
  const k = a.var;
  const old = a.old ? 1 : 0;
  const fem = a.female ? 1 : 0;
  const shift = noise1(t * 0.22 + k * 10) * (0.6 + 0.4 * fem);
  const breathe = sin(t * TAU * (old ? 0.2 : 0.24));
  const hx = 0.018 * shift;
  hipPos(p, hx, -0.012 - Math.abs(shift) * 0.006 - old * 0.03, 0);
  hips(p, 0.02 + old * 0.04, 0.05 * noise1(t * 0.13 + k * 5), 0.045 * shift * (1 + fem));
  stand(p, a, fem ? -0.012 : 0.0, (k - 0.5) * 0.08, (0.5 - k) * 0.05, 0, 0);
  spine(p, 0.015 + breathe * 0.012 + old * 0.18, -0.04 * noise1(t * 0.13 + k * 5), -0.045 * shift * (1 + fem) * 0.7);
  head(p, -0.02 + 0.04 * noise1(t * 0.31 + k * 3) - old * 0.12, 0.22 * noise1(t * 0.17 + k * 7), 0.03 * noise1(t * 0.23));
  if (armsK !== 0) {
    for (const s of SIDES) {
      arm(p, s, 0.04 + 0.02 * breathe + old * 0.08, 0.15 + 0.015 * breathe, 0.0, 0.16 + fem * 0.08 + old * 0.15, 0.4, 0, fem * 0.08, 0.1);
      clav(p, s, 0.018 * breathe, 0);
    }
  }
}

function crouchBody(p, a, depth, t) {
  const P = a.P;
  const d = depth;
  hipPos(p, 0, -0.42 * d, -0.06 * d);
  hips(p, 0.22 * d, 0, 0);
  foot(p, 1, P.hipX + 0.05 * d + 0.014, P.ankleY, 0.03 * d, 0);
  foot(p, -1, -P.hipX - 0.05 * d - 0.014, P.ankleY, -0.12 * d, 0.35 * d);
  p[C_LIK] = 1;
  p[C.toesR] = -0.35 * d;
  spine(p, 0.28 * d, 0, 0);
  head(p, -0.35 * d, 0, 0);
}

// ------------------------------------------------------------------------------------------------
// Seats (drive / ride / sit): hip-joint height above the origin + limb targets
// ------------------------------------------------------------------------------------------------

/**
 * SEATS[type] → {hip: pelvis height above the origin (m, reference), lean, knee, ...}. The origin
 * of a seated character is the floor / footrest point under the seat.
 */
export const SEATS = {
  // reach: hip→ankle distance as a fraction of the leg length; the feet are planted on the floor
  // (origin height) that far ahead by leg IK, fp = foot pitch (negative = toes up on a pedal)
  car: { hip: 0.3, lean: -0.2, thigh: -1.6, knee: 0.7, foot: -0.25, reach: 0.92, fp: -0.25, wheel: [0, 0.68, 0.4], wr: 0.17, hands: 1 },
  truck: { hip: 0.44, lean: -0.08, thigh: -1.5, knee: 0.8, foot: -0.1, reach: 0.86, fp: -0.15, wheel: [0, 0.8, 0.36], wr: 0.21, hands: 1 },
  bus: { hip: 0.44, lean: -0.05, thigh: -1.5, knee: 0.8, foot: -0.1, reach: 0.86, fp: -0.15, wheel: [0, 0.76, 0.36], wr: 0.23, hands: 1, flat: 1 },
  kart: { hip: 0.12, lean: -0.3, thigh: -1.4, knee: 0.3, foot: -0.3, reach: 0.96, fp: -0.4, wheel: [0, 0.48, 0.42], wr: 0.13, hands: 1 },
  sit: { hip: 0.46, lean: 0.02, thigh: -1.5, knee: 1.3, foot: 0.0, reach: 0.72, hands: 0 },
  passenger: { hip: 0.3, lean: -0.18, thigh: -1.6, knee: 0.8, foot: -0.2, reach: 0.86, fp: -0.1, hands: 0 },
  heli: { hip: 0.36, lean: -0.08, thigh: -1.55, knee: 0.9, foot: -0.15, reach: 0.86, fp: -0.2, hands: 2 },
  plane: { hip: 0.32, lean: -0.15, thigh: -1.55, knee: 0.8, foot: -0.2, reach: 0.9, fp: -0.2, hands: 3, wheel: [0, 0.66, 0.38], wr: 0.12 },
  boat: { hip: 0.94, stand: 1, hands: 1, wheel: [0, 1.0, 0.42], wr: 0.2 },
  tank: { hip: 0.46, lean: 0.0, thigh: -1.5, knee: 1.3, foot: 0, reach: 0.72, hands: 0 },
  // two-wheelers: the vehicle's seat point is 0.3 m under the saddle (vehicles/models_road.js)
  motorcycle: { hip: 0.52, lean: 0.4, ride: 1, bars: [0.28, 0.87, 0.56], pegs: [0.13, 0.12, -0.02] },
  bike: { hip: 0.52, lean: 0.4, ride: 1, bars: [0.28, 0.87, 0.56], pegs: [0.13, 0.12, -0.02] },
  scooter: { hip: 0.5, lean: 0.05, ride: 1, bars: [0.27, 0.86, 0.54], pegs: [0.12, 0.1, 0.22] },
  bicycle: { hip: 0.45, lean: 0.32, ride: 1, pedal: 1, bars: [0.22, 0.62, 0.45], crank: [0.0, -0.02, 0.27], crankR: 0.17 },
  jetski: { hip: 0.5, lean: 0.3, ride: 1, bars: [0.26, 0.8, 0.45], pegs: [0.2, 0.12, -0.05], kneel: 1 },
  horse: { hip: 0.62, lean: 0.12, ride: 1, bars: [0.12, 0.85, 0.35], pegs: [0.22, 0.1, 0.02] },
  // gadget rides (state 'ride' + setParams({seat})): the origin stays on the ground / deck under the
  // feet; `pose` picks a standing animation, `lean` = tuck amount 0..1 (boost / air), `turn` = carve
  skate: { hip: 0.86, pose: 'skate' },
  hoverboard: { hip: 0.84, pose: 'board' },
  dronePilot: { hip: 0.94, pose: 'pilot' },
};

/** integrate a cycle phase from the pose clock (poses are stateless; dt is recovered from t) */
function gadgetPhase(a, t, hz) {
  const dt = t - (a.gpT || 0);
  a.gpT = t;
  a.gpPh = ((a.gpPh || 0) + (dt > 0 ? Math.min(dt, 0.25) : 0) * hz * TAU) % (TAU * 64);
  return a.gpPh;
}

/**
 * rocket roller skates: speed-skater stroke (each foot pushes out to the side and back, then lifts
 * and returns under the hips), crouched torso, alternating arm swing; `lean` 1 = boost tuck (arms
 * behind the back, lower), long glides at top speed
 */
function skatePose(p, t, a) {
  const P = a.P;
  const v = a.speed;
  const spd = smoothstep(0.6, 7, v) * (1 - 0.4 * smoothstep(16, 28, v));
  const tuck = Math.max(0, Math.min(1, a.lean || 0));
  const st = a.turn || 0;
  const ph = gadgetPhase(a, t, 0.55 + Math.min(1.0, v * 0.05));
  const sway = sin(ph) * spd * (1 - 0.6 * tuck);
  const d = 0.08 + 0.09 * spd + 0.14 * tuck;
  // weight over the gliding foot: the hips shift away from the pushing side
  hipPos(p, -0.06 * sway, -d, -0.04 - 0.05 * tuck);
  hips(p, 0.22 + 0.12 * spd + 0.18 * tuck, -0.1 * sway + 0.12 * st, 0.06 * sway);
  spine(p, 0.26 + 0.14 * spd + 0.28 * tuck, 0.12 * sway + 0.1 * st, -0.05 * sway);
  head(p, -0.36 - 0.12 * spd - 0.3 * tuck, 0.25 * st - 0.08 * sway, 0);
  for (const s of SIDES) {
    const ps = ph + (s > 0 ? 0 : PI);
    const push = Math.max(0, sin(ps)) * spd * (1 - 0.5 * tuck);
    const rec = Math.max(0, -sin(ps)) * spd * (1 - 0.5 * tuck);
    foot(p, s, s * (P.hipX + 0.035 + 0.24 * push + 0.03 * tuck), P.ankleY + 0.13 * rec * rec, 0.05 - 0.16 * push + 0.03 * rec - 0.04 * tuck, -0.15 * rec);
    // the same-side arm swings back while that leg strokes, the other one forward across the chest
    const sw = sin(ps) * spd * (1 - tuck);
    arm(p, s, 0.1 + 0.7 * sw + 0.85 * tuck, 0.16 + 0.22 * Math.max(0, -sw) + 0.08 * tuck, 0.05 + 0.4 * tuck, 0.3 + 0.35 * Math.max(0, -sw) + 1.0 * tuck, 0.5, 0, 0, 0.1);
    clav(p, s, 0.02, 0.03 * sw);
  }
  p[C_LIK] = 1;
}

/**
 * hoverboard: sideways surf stance (left foot forward along the deck, knees soft), upper body
 * turned back toward the direction of travel, arms out for balance; `lean` 1 = air tuck
 */
function boardPose(p, t, a) {
  const P = a.P;
  const tuck = Math.max(0, Math.min(1, a.lean || 0));
  const st = a.turn || 0;
  const n = noise1(t * 0.9 + a.var * 7);
  const d = 0.15 + 0.015 * sin(t * 2.6) + 0.18 * tuck;
  hipPos(p, 0, -d, 0);
  // hips face the right side of travel (regular stance), knees soft over the toe edge
  hips(p, 0.14 + 0.14 * tuck + 0.1 * st, -1.4, 0.04 * n);
  spine(p, 0.2 + 0.22 * tuck, 0.4, -0.04 * st);
  head(p, -0.12 - 0.15 * tuck, 0.85 + 0.08 * n, 0.06);
  foot(p, 1, 0.02, P.ankleY, 0.27, 0);
  foot(p, -1, -0.02, P.ankleY, -0.25, 0);
  p[C_LIK] = 1;
  // balance: the front (left) arm reaches ahead over the nose, the back arm hangs out behind,
  // both elbows bent; carving swings them with the turn
  arm(p, 1, -0.55 - 0.2 * tuck, 0.7 + 0.15 * st + 0.08 * n, 0.2, 0.55 + 0.3 * tuck, 0.35, 0, 0.1, 0.2);
  arm(p, -1, 0.15, 0.55 - 0.15 * st - 0.08 * n, 0.1, 0.45 + 0.3 * tuck, 0.35, 0, 0.1, 0.1);
  for (const s of SIDES) clav(p, s, 0.03, 0);
}

/** drone pilot: standing, both thumbs on a controller held at the belly, eyes down on its screen */
function pilotPose(p, t, a) {
  idleBody(p, t, a, 0);
  const j = 0.012 * noise1(t * 3.1);
  spine(p, 0.07, 0, 0);
  head(p, 0.34, 0.06 * noise1(t * 0.4), 0);
  for (const s of SIDES) {
    arm(p, s, -0.5, 0.14, 0.25, 1.5, 0.7, -0.25, 0.15, 0.5);
    clav(p, s, 0, 0.04);
    handTarget(a, s, s * 0.095, 1.06 + s * j, 0.28);
  }
}

const GADGET_POSE = { skate: skatePose, board: boardPose, pilot: pilotPose };

/** writes a seated / riding pose; arm targets (character space) are put in a.handTarget for IK */
function seatPose(p, t, a, seatName) {
  const S = SEATS[seatName] || SEATS.car;
  if (S.pose) {
    GADGET_POSE[S.pose](p, t, a);
    return;
  }
  const P = a.P;
  const st = a.turn || 0;
  const hipBase = P.hipY + 0.045;
  if (S.stand) {
    idleBody(p, t, a, 0);
    stand(p, a, 0.08, 0.06, -0.08, 0, 0);
  } else if (S.ride) {
    // riding: hips on the saddle, feet on pegs or pedals
    hipPos(p, 0, S.hip * a.invScale - hipBase, -0.05);
    const lean = S.lean;
    const roll = -st * 0.12;
    hips(p, lean * 0.5, 0, roll * 0.5);
    spine(p, lean * 0.6, -st * 0.08, roll);
    head(p, -lean * 0.9, -st * 0.3, -roll * 0.6);
    if (S.pedal) {
      const ang = a.pedalPhase;
      for (const s of SIDES) {
        const an = ang + (s > 0 ? 0 : PI);
        foot(p, s, s * (P.hipX + 0.02), (S.crank[1] + sin(an) * S.crankR) * a.invScale + P.ankleY * 0.6, (S.crank[2] + cos(an) * S.crankR) * a.invScale - 0.05, 0.15 + 0.2 * sin(an + 0.6));
      }
    } else if (S.kneel) {
      for (const s of SIDES) foot(p, s, s * S.pegs[0] * a.invScale, S.pegs[1] * a.invScale, (S.pegs[2] - 0.1) * a.invScale, 0.9);
    } else {
      for (const s of SIDES) foot(p, s, s * S.pegs[0] * a.invScale, S.pegs[1] * a.invScale + P.ankleY * 0.5, S.pegs[2] * a.invScale, 0.1);
    }
    p[C_LIK] = 1;
    for (const s of SIDES) arm(p, s, -0.9, 0.25, 0.4, 0.6, 1.25, 0.1, 0, 0.3);
    a.handTargetOn = 1;
    const bx = S.bars[0];
    const by = S.bars[1];
    const bz = S.bars[2];
    const rot = st * 0.35;
    // handlebar rotation around the steering axis
    a.handL[0] = cos(rot) * bx;
    a.handL[1] = by;
    a.handL[2] = bz - sin(rot) * bx;
    a.handR[0] = -cos(rot) * bx;
    a.handR[1] = by;
    a.handR[2] = bz + sin(rot) * bx;
  } else {
    // sitting
    hipPos(p, 0, S.hip * a.invScale - hipBase, -0.02);
    hips(p, 0, 0, 0);
    spine(p, S.lean + 0.02 * sin(t * 1.3), -st * 0.05, 0);
    head(p, -S.lean * 0.5 + 0.04, -st * 0.35, 0);
    for (const s of SIDES) leg(p, s, S.thigh, 0.1, 0.06, S.knee, S.foot, 0);
    p[C_LIK] = 0;
    if (S.reach) {
      // feet flat on the floor in front of the seat, whatever the character's size
      const L = P.hipY - P.ankleY;
      const dy = Math.max(0, S.hip * a.invScale - 0.04 - P.ankleY);
      const d = Math.max(dy + 0.05, S.reach * L);
      const dz = Math.sqrt(d * d - dy * dy);
      for (const s of SIDES) foot(p, s, s * (P.hipX + 0.035), P.ankleY, dz - 0.02, S.fp || 0);
      p[C_LIK] = 1;
    }
    if (S.hands === 1 && S.wheel) {
      for (const s of SIDES) arm(p, s, -1.05, 0.2, 0.3, 0.75, 1.2, 0.1, 0, 0.5);
      const W = S.wheel;
      const r = S.wr;
      const base = 0.75; // ~10 and 2 o'clock
      const rot = st * 1.3;
      a.handTargetOn = 1;
      a.handL[0] = W[0] + sin(base - rot) * r;
      a.handL[1] = W[1] + cos(base - rot) * r * 0.9;
      a.handL[2] = W[2] - sin(base - rot) * r * 0.25;
      a.handR[0] = W[0] - sin(base + rot) * r;
      a.handR[1] = W[1] + cos(base + rot) * r * 0.9;
      a.handR[2] = W[2] - sin(base + rot) * r * 0.25;
    } else if (S.hands === 2) {
      // heli: right hand on the cyclic between the knees, left on the collective at the side
      arm(p, -1, -0.65, 0.05, 0.3, 1.0, 1.3, 0.1, 0, 0.3);
      arm(p, 1, -0.2, 0.22, 0.2, 0.9, 1.3, 0.1, 0, 0.3);
    } else if (S.hands === 3) {
      for (const s of SIDES) arm(p, s, -1.0, 0.22, 0.3, 0.8, 1.2, 0.1, 0, 0.5);
      a.handTargetOn = 1;
      const W = S.wheel;
      const rot = st * 0.6;
      a.handL[0] = W[0] + cos(rot) * S.wr;
      a.handL[1] = W[1] + sin(rot) * S.wr;
      a.handL[2] = W[2];
      a.handR[0] = W[0] - cos(rot) * S.wr;
      a.handR[1] = W[1] - sin(rot) * S.wr;
      a.handR[2] = W[2];
    } else {
      // passenger / bench: hands resting on the thighs
      for (const s of SIDES) arm(p, s, -0.45, 0.12, 0.25, 0.85, 0.45, -0.2, 0, 0.6);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Poses
// ------------------------------------------------------------------------------------------------

/** STATE_FLAGS[name]: upper = upper-body state (legs keep walking when the character moves) */
export const STATE_FLAGS = {
  aim1h: 'upper', aim2h: 'upper', shoot: 'upper', reload: 'upper', carry: 'upper', phone: 'upper', smoke: 'upper', talk: 'upper',
  wave: 'upper', point: 'upper', throw: 'upper', handsUp: 'upper',
};

/** locomotion states (use the gait) */
export const LOCO = { walk: 0, run: 0, sprint: 2, crouchWalk: 1, flee: 3, carry: 0, push: 4 };

/**
 * handTarget(a, side, x, y, z) — arm IK target for a hand grip in reference-body character space
 * (1.75 m body, facing +Z); turns hand IK on for both hands (character.js scales seat targets by
 * invScale, so reference coordinates are stored pre-multiplied by the body scale).
 */
function handTarget(a, s, x, y, z) {
  const k = 1 / a.invScale;
  const h = s > 0 ? a.handL : a.handR;
  h[0] = x * k;
  h[1] = y * k;
  h[2] = z * k;
  a.handTargetOn = 1;
}

/** rotate (x, z) about the body axis by yaw (+ = to the character's left) and write a hand target */
function handTargetYaw(a, s, x, y, z, yaw) {
  const c = cos(yaw);
  const sn = sin(yaw);
  handTarget(a, s, x * c + z * sn, y, -x * sn + z * c);
}

function aimUpper(p, t, a, two) {
  const ap = a.aimPitch; // + = down
  const ay = a.aimYaw;
  const yawB = Math.max(-1.2, Math.min(1.2, ay));
  // torso turns with the aim, head finishes it
  set3(p, C.spine, 0.04 + ap * 0.15, 0.25 * yawB + (two ? 0.2 : 0.18), 0);
  set3(p, C.chest, 0.03 + ap * 0.25, 0.3 * yawB + (two ? 0.15 : 0.1), 0);
  set3(p, C.neck, ap * 0.2, 0.2 * yawB - (two ? 0.2 : 0.15), 0);
  set3(p, C.head, ap * 0.35, 0.25 * yawB - (two ? 0.22 : 0.12), two ? 0.12 : 0);
  if (two) {
    // rifle: FK guess (hand curl / wrists) + IK: the trigger hand sits at the stock against the right
    // shoulder (which turned forward with the torso), the support hand on the fore-grip along the aim
    arm(p, -1, -1.25 + ap * 0.9, 0.62, -0.2, 1.35, 1.2, 0.0, 0.25, 0.0);
    arm(p, 1, -1.4 + ap * 0.9, 0.1, -0.5, 0.55, 1.0, 0.0, 0.0, -0.6);
    clav(p, -1, 0.05, 0.05);
    clav(p, 1, 0.02, 0.12);
    const tyaw = p[C.hips + 1] + p[C.spine + 1] + p[C.chest + 1];
    const dx = sin(ay) * cos(ap);
    const dy = -sin(ap);
    const dz = cos(ay) * cos(ap);
    // stock point in the torso frame, then along the gun axis
    const c = cos(tyaw);
    const sn = sin(tyaw);
    const sx = -0.1 * c + 0.17 * sn;
    const sz = 0.1 * sn + 0.17 * c;
    const sy = 1.36 - 0.05 * ap;
    handTarget(a, -1, sx + dx * 0.1, sy + dy * 0.1 - 0.04, sz + dz * 0.1);
    handTarget(a, 1, sx + dx * 0.36, sy + dy * 0.36 - 0.05, sz + dz * 0.36);
  } else {
    arm(p, -1, -1.52 + ap * 0.95, -0.1, 0.0, 0.06, 1.3, 0.0, 0.0, 0.2);
    arm(p, 1, 0.05, 0.12, 0, 0.25, 0.45, 0, 0, 0.1);
    clav(p, -1, 0.02, 0.1);
  }
  a.upperAim = 1;
}

const POSES = {
  idle(p, t, a) {
    idleBody(p, t, a, 1);
  },
  walk(p, t, a) {
    gaitPose(p, a, 0);
  },
  run(p, t, a) {
    gaitPose(p, a, 0);
  },
  sprint(p, t, a) {
    gaitPose(p, a, 2);
  },
  crouch(p, t, a) {
    crouchBody(p, a, 1, t);
    for (const s of SIDES) arm(p, s, -0.35, 0.18, 0.2, 0.9, 0.6, 0, 0, 0.3);
    p[C.spine] += 0.02 * sin(t * 1.5);
  },
  crouchWalk(p, t, a) {
    gaitPose(p, a, 1);
    for (const s of SIDES) {
      const o = s > 0 ? C.upperArmL : C.upperArmR;
      p[o] = p[o] * 0.4 - 0.4;
      p[s > 0 ? C.lowerArmL : C.lowerArmR] = -0.95;
    }
  },
  jump(p, t, a) {
    const k = smoothstep(0, 0.18, t);
    hipPos(p, 0, 0.02 * k, 0);
    hips(p, 0.05, 0, 0);
    leg(p, 1, -0.75 * k, 0.06, 0, 1.15 * k, 0.45 * k);
    leg(p, -1, 0.22 * k, 0.06, 0, 0.55 * k, 0.6 * k);
    spine(p, 0.12 - 0.08 * k, 0, 0);
    head(p, -0.1, 0, 0);
    arm(p, 1, 0.4 * k, 0.3, 0.1, 0.5, 0.7);
    arm(p, -1, -0.8 * k, 0.3, 0.1, 0.8, 0.7);
  },
  fall(p, t, a) {
    const w = sin(t * 7.5);
    const w2 = sin(t * 6.1 + 1);
    hips(p, 0.05, 0, 0.03 * w);
    leg(p, 1, -0.45 + 0.2 * w, 0.1, 0, 0.7 + 0.2 * w2, 0.3);
    leg(p, -1, -0.05 - 0.2 * w, 0.1, 0, 0.45 - 0.15 * w2, 0.35);
    spine(p, 0.08, 0, 0);
    head(p, -0.2, 0, 0);
    arm(p, 1, -0.4 + 0.25 * w2, 1.05 + 0.15 * w, 0.2, 0.4, 0.3);
    arm(p, -1, -0.4 - 0.25 * w2, 1.05 - 0.15 * w, 0.2, 0.4, 0.3);
  },
  land(p, t, a) {
    const k = 1 - smoothstep(0.05, 0.4, t);
    crouchBody(p, a, 0.75 * k + 0.05, t);
    p[C_FR + 2] = -0.02;
    p[C_FR + 3] = 0;
    p[C.toesR] = 0;
    for (const s of SIDES) arm(p, s, -0.35 * k, 0.35 * k + 0.1, 0.2, 0.6 * k + 0.2, 0.6);
  },
  climb(p, t, a) {
    const c = t * 3.2;
    const s1 = sin(c);
    hipPos(p, 0, -0.05, -0.12);
    hips(p, -0.05, 0, 0.05 * s1);
    spine(p, -0.1, 0, 0);
    head(p, -0.35, 0, 0);
    arm(p, 1, -2.75 + 0.35 * s1, 0.22, 0.2, 0.45 - 0.35 * s1, 1.2);
    arm(p, -1, -2.75 - 0.35 * s1, 0.22, 0.2, 0.45 + 0.35 * s1, 1.2);
    leg(p, 1, -0.85 + 0.55 * s1, 0.12, 0.1, 1.35 - 0.5 * s1, 0.25);
    leg(p, -1, -0.85 - 0.55 * s1, 0.12, 0.1, 1.35 + 0.5 * s1, 0.25);
  },
  swim(p, t, a) {
    const c = t * 4.0;
    hipPos(p, 0, -0.72, 0);
    hips(p, 1.38, 0.18 * sin(c), 0);
    spine(p, -0.12, -0.16 * sin(c), 0);
    const breathe = smoothstep(0.6, 0.9, sin(c * 0.5));
    head(p, -0.8, 0.9 * breathe, 0.2 * breathe);
    for (const s of SIDES) {
      const ph = c + (s > 0 ? 0 : PI);
      // front crawl: recovery over the water, pull underneath
      const pitch = -PI + ((ph % TAU) + TAU) % TAU;
      arm(p, s, pitch, 0.25 + 0.25 * sat(sin(ph)), 0.3, 0.3 + 0.6 * sat(sin(ph)), 0.2, 0.2);
      leg(p, s, 0.12 * sin(c * 3 + (s > 0 ? 0 : PI)), 0.05, 0, 0.25 + 0.15 * sin(c * 3 + (s > 0 ? 0.5 : PI + 0.5)), 0.7);
    }
  },
  swimIdle(p, t, a) {
    const c = t * 2.4;
    hipPos(p, 0, -0.75 + 0.02 * sin(c), 0);
    hips(p, 0.12, 0, 0);
    spine(p, 0.05, 0, 0);
    head(p, -0.12, 0.25 * noise1(t * 0.3), 0);
    for (const s of SIDES) {
      arm(p, s, -0.5 + 0.15 * sin(c), 0.75 + 0.25 * sin(c + s), 0.5, 0.55, 0.15, 0, 0.3 * sin(c));
      leg(p, s, -0.25 + 0.35 * sin(c + (s > 0 ? 0 : PI)), 0.12, 0, 0.6 + 0.35 * sin(c + (s > 0 ? 0.6 : PI + 0.6)), 0.4);
    }
  },
  dive(p, t, a) {
    const c = t * 2.2;
    const k = sin(c);
    hipPos(p, 0, -0.65, 0);
    hips(p, 1.65, 0, 0);
    spine(p, -0.05, 0, 0);
    head(p, -0.55, 0, 0);
    for (const s of SIDES) {
      arm(p, s, -2.9 + 1.4 * sat(k), 0.15 + 1.2 * sat(k), 0.2, 0.4 * sat(-k), 0.2);
      leg(p, s, 0.1 - 0.5 * sat(-k), 0.35 * sat(-k), 0.4, 1.4 * sat(-k) + 0.1, 0.8);
    }
  },
  sit(p, t, a) {
    seatPose(p, t, a, a.seat || 'sit');
  },
  drive(p, t, a) {
    seatPose(p, t, a, a.seat || 'car');
  },
  ride(p, t, a) {
    seatPose(p, t, a, a.seat || 'motorcycle');
  },
  punch(p, t, a) {
    ONESHOTS.punch.fn(p, Math.min(t, 0.2), a);
  },
  kick(p, t, a) {
    ONESHOTS.kick.fn(p, Math.min(t, 0.25), a);
  },
  aim1h(p, t, a) {
    idleBody(p, t, a, 0);
    stand(p, a, 0.03, 0.08, -0.06, 0, 0);
    aimUpper(p, t, a, false);
  },
  aim2h(p, t, a) {
    idleBody(p, t, a, 0);
    stand(p, a, 0.06, 0.12, -0.1, 0, 0);
    p[C.hips + 1] += 0.1;
    aimUpper(p, t, a, true);
  },
  shoot(p, t, a) {
    POSES.aim2h(p, t, a);
  },
  reload(p, t, a) {
    idleBody(p, t, a, 0);
    ONESHOTS.reload.fn(p, (t % 1.2), a, true);
  },
  throw(p, t, a) {
    idleBody(p, t, a, 0);
    ONESHOTS.throw.fn(p, Math.min(t, 0.3), a, true);
  },
  carry(p, t, a) {
    idleBody(p, t, a, 0);
    // a box held in front of the belly
    for (const s of SIDES) {
      arm(p, s, -0.75, 0.2, -0.15, 1.2, 1.0, -0.2, 0, -0.4);
      handTarget(a, s, s * 0.17, 1.0, 0.3);
    }
    set3(p, C.spine, -0.06, 0, 0);
    set3(p, C.chest, -0.05, 0, 0);
  },
  push(p, t, a) {
    gaitPose(p, a, 4);
    p[C.hips] += 0.2;
    p[C.spine] += 0.15;
    p[C.chest] += 0.1;
    for (const s of SIDES) {
      arm(p, s, -1.35, 0.1, -0.2, 0.35, 0.2, -0.9, 0, 0.6);
      handTarget(a, s, s * 0.19, 1.3, 0.52);
    }
  },
  hit(p, t, a) {
    idleBody(p, t, a, 1);
    ONESHOTS.hit.fn(p, Math.min(t, 0.12), a);
  },
  stagger(p, t, a) {
    const c = t * 5.5;
    const s1 = sin(c);
    hipPos(p, 0.05 * s1, -0.06, 0);
    hips(p, 0.1, 0.2 * s1, 0.12 * s1);
    stand(p, a, 0.08, 0.15 * s1, -0.15 * s1, 0, 0);
    spine(p, 0.18 + 0.1 * sin(c * 1.3), -0.2 * s1, -0.15 * s1);
    head(p, 0.2 * sin(c * 0.7), 0.2 * s1, 0.2 * sin(c * 1.1));
    for (const s of SIDES) arm(p, s, -0.3 + 0.3 * sin(c + s), 0.5 + 0.3 * sin(c * 1.2 + s), 0.3, 0.5, 0.2);
  },
  die(p, t, a) {
    deathPose(p, t, a);
  },
  lie(p, t, a) {
    deathPose(p, 10 + t, a);
  },
  getUp(p, t, a) {
    getUpPose(p, t, a);
  },
  handsUp(p, t, a) {
    idleBody(p, t, a, 0);
    const tr = 0.03 * sin(t * 13);
    // surrender: upper arms raised ~50° above the shoulders, elbows bent ~55°, open hands above
    // the head (hands ≈ 0.1 m over the crown, 0.27 m out), shoulders shrugged, a nervous tremble
    for (const s of SIDES) {
      arm(p, s, -0.25, 2.45 + tr, 1.3, 0.9 + 0.6 * tr, 0.08, -0.15, 0);
      clav(p, s, 0.1, 0);
    }
    head(p, 0.1, 0.25 * noise1(t), 0);
  },
  cower(p, t, a) {
    crouchBody(p, a, 0.95, t);
    p[C.spine] += 0.3;
    p[C.chest] += 0.25;
    const tr = 0.03 * sin(t * 17);
    for (const s of SIDES) arm(p, s, -2.3, 0.55, 0.5, 2.3 + tr, 1.3, 0.3);
    head(p, 0.55 + tr, 0, 0);
    a.expr = 3;
  },
  flee(p, t, a) {
    gaitPose(p, a, 3);
    const look = smoothstep(0.4, 0.9, sin(t * 1.1));
    set3(p, C.neck, -0.1, 0.6 * look, 0);
    set3(p, C.head, -0.1, 0.6 * look, 0);
    for (const s of SIDES) {
      const o = s > 0 ? C.upperArmL : C.upperArmR;
      p[o + 2] += s * (0.6 + 0.25 * sin(t * 13 + s));
      p[o] -= 0.6;
    }
    a.expr = 2;
  },
  talk(p, t, a) {
    idleBody(p, t, a, 1);
    const g1 = noise1(t * 1.7 + 3);
    const g2 = noise1(t * 1.3 + 7);
    arm(p, -1, -0.45 - 0.25 * sat(g1), 0.15, 0.6, 1.4 + 0.3 * g1, 0.3, -0.3, 0, 1.2);
    arm(p, 1, -0.2 - 0.3 * sat(g2), 0.12, 0.5, 1.1 + 0.4 * g2, 0.3, -0.3, 0, 1.0);
    head(p, 0.05 * sin(t * 2.3), 0.15 * noise1(t * 0.9), 0.05 * sin(t * 1.7));
    a.talking = 1;
  },
  phone(p, t, a) {
    idleBody(p, t, a, 1);
    arm(p, -1, -0.62, 0.4, 0.1, 2.35, 0.9, 0.3, 0.2, 0.3);
    clav(p, -1, 0.06, 0.05);
    head(p, 0.05, -0.15, -0.12);
    a.talking = 0.6;
  },
  smoke(p, t, a) {
    idleBody(p, t, a, 1);
    const cyc = t % 6;
    const k = bump(cyc, 0.5, 2.2);
    arm(p, -1, -0.3 - 0.5 * k, 0.15 + 0.1 * k, 0.3, 0.9 + 1.4 * k, 0.6, 0, 0, 0.6);
    arm(p, 1, -0.25, 0.1, -0.9, 1.45, 0.4, -0.3, 0, 0.4);
    head(p, 0.05 - 0.15 * k, 0, 0);
  },
  lean(p, t, a) {
    const P = a.P;
    hipPos(p, 0.03, -0.04, -0.06);
    hips(p, -0.1, 0.05, 0.06);
    foot(p, 1, P.hipX + 0.06, P.ankleY, 0.12, 0);
    foot(p, -1, -P.hipX + 0.04, P.ankleY + 0.28, -0.25, 0.3);
    p[C_LIK] = 1;
    spine(p, -0.08, 0, -0.04);
    head(p, 0.05 + 0.04 * noise1(t * 0.4), 0.3 * noise1(t * 0.2), 0);
    // arms crossed
    arm(p, 1, -0.5, 0.22, -1.0, 1.75, 0.6, 0.0, 0, 0.3);
    arm(p, -1, -0.42, 0.26, -1.05, 1.85, 0.6, 0.0, 0, 0.3);
  },
  cheer(p, t, a) {
    const c = t * 6.5;
    const j = sat(sin(c));
    hipPos(p, 0, 0.06 * j - 0.03, 0);
    stand(p, a, 0.03, 0, 0, 0, 0);
    p[C_FL + 1] += 0.06 * j;
    p[C_FR + 1] += 0.06 * j;
    spine(p, -0.12, 0, 0);
    head(p, -0.25, 0, 0);
    for (const s of SIDES) arm(p, s, -0.3, 2.55 + 0.25 * sin(c + s), 0.6, 0.35 + 0.35 * sat(-sin(c)), 1.45);
    a.expr = 1;
    a.mouthOpen = 1;
  },
  wave(p, t, a) {
    idleBody(p, t, a, 1);
    ONESHOTS.wave.fn(p, 0.5 + (t % 1.2), a, true);
  },
  point(p, t, a) {
    idleBody(p, t, a, 1);
    ONESHOTS.point.fn(p, 0.5, a, true);
  },
  dance1(p, t, a) {
    // groove: step-touch side to side on the beat with shoulder bounces and arm swings
    const bpm = 2.1;
    const b = t * bpm; // beats
    const step = sin(b * PI);
    const bounce = Math.abs(sin(b * PI));
    const P = a.P;
    hipPos(p, 0.07 * step, -0.05 - 0.04 * (1 - bounce), 0);
    hips(p, 0.05, 0.2 * step, -0.12 * step);
    foot(p, 1, P.hipX + 0.1 + 0.08 * sat(step), P.ankleY + 0.05 * sat(-step), 0.02, 0.25 * sat(-step));
    foot(p, -1, -P.hipX - 0.1 - 0.08 * sat(-step), P.ankleY + 0.05 * sat(step), 0.02, 0.25 * sat(step));
    p[C_LIK] = 1;
    spine(p, 0.06, -0.3 * step, 0.12 * step);
    head(p, -0.05 + 0.1 * bounce, 0.15 * step, -0.1 * step);
    const sw = sin(b * PI + 0.5);
    arm(p, 1, -0.5 - 0.6 * sw, 0.35, 0.3, 1.5 + 0.3 * sw, 1.3);
    arm(p, -1, -0.5 + 0.6 * sw, 0.35, 0.3, 1.5 - 0.3 * sw, 1.3);
    clav(p, 1, 0.1 * bounce, 0);
    clav(p, -1, 0.1 * bounce, 0);
    a.expr = 1;
  },
  dance2(p, t, a) {
    // disco: alternate pointing up-across / down-across with hip sway
    const b = t * 2.0;
    const half = Math.floor(b) % 2;
    const ph = b - Math.floor(b);
    const hit = smoothstep(0, 0.25, ph);
    const s = half ? 1 : -1;
    const P = a.P;
    hipPos(p, 0.05 * s * hit, -0.06, 0);
    hips(p, 0.04, 0.18 * s * hit, -0.12 * s * hit);
    foot(p, 1, P.hipX + 0.08, P.ankleY, 0.05, 0);
    foot(p, -1, -P.hipX - 0.08, P.ankleY, -0.05, 0);
    p[C_LIK] = 1;
    spine(p, 0.0, -0.25 * s * hit, 0.18 * s * hit);
    head(p, -0.15 * s * hit, 0.4 * s * hit, 0);
    // pointing arm across the body, the other on the hip
    const up = s > 0 ? 1 : -1;
    arm(p, -s, -1.4 - 1.1 * hit * (up > 0 ? 1 : 0) + 0.6 * hit * (up < 0 ? 1 : 0), 0.4, 0, 0.05, 0.8, 0, 0);
    arm(p, s, 0.3, 0.75, -0.8, 1.9, 1.2, 0.4, 0, 0.6);
    a.expr = 1;
  },
  dance3(p, t, a) {
    // running man / shuffle: knees pump, arms punch on the beat
    const b = t * 2.4;
    const ph = b * PI;
    const s1 = sin(ph);
    const P = a.P;
    hipPos(p, 0, -0.07 + 0.04 * Math.abs(cos(ph)), 0);
    hips(p, 0.12, 0.1 * s1, 0);
    foot(p, 1, P.hipX + 0.04, P.ankleY + 0.22 * sat(s1), 0.12 * s1, 0.3 * sat(s1));
    foot(p, -1, -P.hipX - 0.04, P.ankleY + 0.22 * sat(-s1), -0.12 * s1, 0.3 * sat(-s1));
    p[C_LIK] = 1;
    spine(p, 0.1, -0.2 * s1, 0);
    head(p, 0.08 * Math.abs(s1), 0.1 * s1, 0);
    arm(p, 1, -0.9 * sat(-s1) + 0.3 * sat(s1), 0.3, 0.2, 1.3 + 0.4 * sat(s1), 1.5);
    arm(p, -1, -0.9 * sat(s1) + 0.3 * sat(-s1), 0.3, 0.2, 1.3 + 0.4 * sat(-s1), 1.5);
    a.expr = 1;
    a.mouthOpen = 0.5;
  },
  parachute(p, t, a) {
    const sw = sin(t * 1.4) * 0.05;
    hips(p, -0.05, 0, sw);
    spine(p, 0.0, 0, -sw * 0.5);
    head(p, -0.15, 0.2 * noise1(t * 0.3), 0);
    for (const s of SIDES) arm(p, s, -0.25 - 0.15 * (a.turn || 0) * s, 2.45 - 0.35 * sat((a.turn || 0) * s), 0.6, 1.0, 1.3);
    leg(p, 1, -0.35 + sw * 2, 0.08, 0.1, 0.5, 0.45);
    leg(p, -1, -0.2 - sw * 2, 0.08, 0.1, 0.4, 0.45);
  },
  glide(p, t, a) {
    const f = sin(t * 3) * 0.03;
    hipPos(p, 0, -0.5, 0);
    hips(p, 1.3, 0, -(a.turn || 0) * 0.3);
    spine(p, -0.22, 0, 0);
    head(p, -0.9, 0, 0);
    for (const s of SIDES) arm(p, s, 0.15, 1.35 + f, -0.3, 0.12, 0.2, 0, 0, 0);
    for (const s of SIDES) leg(p, s, 0.08, 0.28, 0, 0.1, 0.7);
  },
  skydive(p, t, a) {
    const f = sin(t * 9) * 0.04;
    hipPos(p, 0, -0.5, 0);
    hips(p, 1.35, 0, -(a.turn || 0) * 0.25);
    spine(p, -0.35, 0, 0);
    head(p, -1.05, 0, 0);
    for (const s of SIDES) arm(p, s, -0.15, 1.45 + f * s, 0.9, 1.5, 0.3, 0, 0);
    for (const s of SIDES) leg(p, s, 0.35, 0.3, 0, 1.25 + f, 0.6);
  },
  jetpack(p, t, a) {
    const f = sin(t * 4) * 0.05;
    hipPos(p, 0, 0, 0);
    hips(p, 0.08 + 0.1 * (a.lean || 0), 0, -(a.turn || 0) * 0.15);
    spine(p, 0.06, 0, 0);
    head(p, -0.15, 0, 0);
    for (const s of SIDES) arm(p, s, -0.55, 0.25, 0.5, 1.4, 1.4, 0.0, 0, 0.6);
    leg(p, 1, -0.25 + f, 0.08, 0.1, 0.45 + f, 0.5);
    leg(p, -1, -0.05 - f, 0.08, 0.1, 0.35 - f, 0.5);
  },
  grapple(p, t, a) {
    const sw = sin(t * 2.2);
    hips(p, 0.15 * sw, 0, 0);
    spine(p, -0.08, 0, 0);
    head(p, -0.35, 0, 0);
    arm(p, -1, -2.9, 0.05, 0, 0.1, 1.5);
    arm(p, 1, -0.6 + 0.3 * sw, 0.5, 0.3, 0.9, 0.9);
    leg(p, 1, -0.45 - 0.2 * sw, 0.06, 0, 0.7, 0.4);
    leg(p, -1, -0.15 - 0.2 * sw, 0.06, 0, 0.5, 0.4);
  },
  ragdoll(p, t, a) {
    ragdollPose(p, t, a);
  },
};

// ------------------------------------------------------------------------------------------------
// Death / get up / ragdoll
// ------------------------------------------------------------------------------------------------

function deathPose(p, t, a) {
  const P = a.P;
  const dir = a.dieDir; // 0 back, 1 front, 2 left, 3 right
  const hipBase = P.hipY + 0.045;
  const buckle = smoothstep(0, 0.32, t);
  const fall = smoothstep(0.18, 0.85, t);
  const f2 = fall * fall;
  const settle = smoothstep(0.75, 1.05, t);
  const bounce = bump(t, 0.82, 1.05) * 0.05;
  if (dir === 1) {
    // forward onto the face / chest
    hipPos(p, 0, lerp(-0.08 * buckle, 0.14 - hipBase, f2) + bounce, lerp(0, 0.5, f2));
    hips(p, lerp(0.25 * buckle, PI / 2 + 0.02, f2), 0.2 * fall, 0.08 * fall);
    spine(p, lerp(0.2, -0.15, fall), 0, 0);
    head(p, lerp(0.2, -0.6, fall), 0.9 * settle, 0);
    arm(p, 1, lerp(-0.4, 0.15, fall), lerp(0.2, 1.4, fall), 0.4, lerp(0.6, 1.4, fall), 0.4);
    arm(p, -1, lerp(-0.5, -0.3, fall), lerp(0.2, 0.25, fall), 0.2, lerp(0.6, 0.3, fall), 0.4);
    leg(p, 1, lerp(-0.1, 0.0, fall), 0.1 * fall, 0, lerp(0.7 * buckle, 0.2, fall), 0.4 + 0.5 * fall);
    leg(p, -1, lerp(0.05, -0.05, fall), 0.15 * fall, 0, lerp(0.5 * buckle, 0.9, fall), 0.4 + 0.5 * fall);
  } else {
    const side = dir === 2 ? 1 : dir === 3 ? -1 : 0;
    hipPos(p, side * 0.3 * f2, lerp(-0.1 * buckle, 0.12 - hipBase, f2) + bounce, lerp(0, -0.5, f2) * (side ? 0.5 : 1));
    hips(p, lerp(0.1 * buckle, -PI / 2 + 0.06, f2) * (side ? 0.6 : 1), side * 0.6 * fall, side * -0.9 * f2);
    spine(p, lerp(0.15 * buckle, -0.05, fall), 0, 0);
    head(p, lerp(0.15, -0.1, fall), (0.6 + 0.3 * a.var) * settle * (a.var > 0.5 ? 1 : -1), 0.1 * settle);
    arm(p, 1, lerp(-0.3, -0.3 + a.var * 0.5, fall), lerp(0.15, 1.1 + 0.4 * a.var, fall), 0.3, lerp(0.5, 0.25, fall), 0.4);
    arm(p, -1, lerp(-0.3, -0.5, fall), lerp(0.15, 0.6, fall), 0.3, lerp(0.5, 0.9, fall), 0.4);
    leg(p, 1, lerp(-0.2, -0.25, fall), lerp(0, 0.18, fall), 0.2, lerp(0.9 * buckle, 0.15, fall), lerp(0.3, 0.5, fall));
    leg(p, -1, lerp(0.05, -0.45 * a.var, fall), lerp(0, 0.1, fall), 0.15, lerp(0.6 * buckle, 0.9 * a.var, fall), lerp(0.3, 0.5, fall));
  }
  p[C_LIK] = 0;
  if (t > 1.2) {
    const br = sin(t * 1.4) * 0.008 * (a.dead ? 0 : 1);
    p[C.chest] += br;
  }
  a.expr = a.dead ? 5 : 4;
}

function getUpPose(p, t, a) {
  const P = a.P;
  const hipBase = P.hipY + 0.045;
  // 0 lying → 0.45 sitting up → 0.8 one knee → 1.25 standing
  const sitK = smoothstep(0.0, 0.45, t);
  const kneeK = smoothstep(0.4, 0.8, t);
  const standK = smoothstep(0.75, 1.25, t);
  if (t < 0.45) {
    hipPos(p, 0, 0.12 - hipBase + 0.04 * sitK, -0.45 + 0.1 * sitK);
    hips(p, lerp(-PI / 2 + 0.06, -0.5, sitK), 0, 0);
    spine(p, lerp(0, 0.6, sitK), 0, 0);
    head(p, lerp(-0.1, 0.2, sitK), 0, 0);
    leg(p, 1, lerp(-0.2, -1.2, sitK), 0.1, 0, lerp(0.15, 1.6, sitK), 0.3);
    leg(p, -1, lerp(-0.3, -0.7, sitK), 0.12, 0, lerp(0.3, 0.6, sitK), 0.3);
    arm(p, 1, lerp(-0.2, 0.5, sitK), 0.35, 0.2, 0.3, 0.3, 0.6);
    arm(p, -1, lerp(-0.2, 0.5, sitK), 0.35, 0.2, 0.3, 0.3, 0.6);
    p[C_LIK] = 0;
  } else {
    // kneel → stand with IK feet
    const k = standK;
    hipPos(p, 0, lerp(-0.5, -0.015, k), lerp(-0.12, 0, k));
    hips(p, lerp(0.45, 0.02, k), 0, 0);
    foot(p, 1, P.hipX + 0.014, P.ankleY, lerp(0.15, 0, k), 0);
    foot(p, -1, -P.hipX - 0.014, lerp(0.1, P.ankleY, k), lerp(-0.35, 0, k), lerp(1.1, 0, k));
    p[C_LIK] = 1;
    p[C.toesR] = lerp(-0.9, 0, k);
    spine(p, lerp(0.35, 0.02, k), 0, 0);
    head(p, lerp(-0.2, 0, k), 0, 0);
    arm(p, 1, lerp(-0.6, 0.05, k), 0.15, 0.2, lerp(0.5, 0.15, k), 0.4, lerp(-0.6, 0, k));
    arm(p, -1, lerp(-0.2, 0.05, k), 0.15, 0.2, lerp(0.3, 0.15, k), 0.4);
    void kneeK;
  }
}

/** limp flailing body driven by a.tumble (0..1) and the local velocity (limbs trail behind) */
function ragdollPose(p, t, a) {
  const k = a.tumble;
  const vx = a.velX;
  const vy = a.velY;
  const vz = a.velZ;
  const sp = Math.min(1, Math.hypot(vx, vy, vz) / 8);
  const fl = k * (0.4 + 0.6 * sp);
  const n1 = noise1(t * 7.3);
  const n2 = noise1(t * 6.1 + 2);
  const n3 = noise1(t * 8.7 + 4);
  const n4 = noise1(t * 5.3 + 6);
  // trailing: limbs swept opposite to the velocity (local)
  const trailZ = Math.max(-1, Math.min(1, -vz / 6));
  const trailY = Math.max(-1, Math.min(1, -vy / 8));
  hips(p, 0, 0, 0);
  spine(p, 0.25 * n1 * fl + 0.15 * (1 - k), 0.3 * n2 * fl, 0.2 * n3 * fl);
  head(p, 0.35 * n3 * fl + 0.2 * (1 - k), 0.5 * n1 * fl, 0.3 * n4 * fl);
  for (const s of SIDES) {
    const m = s > 0 ? n1 : n2;
    const q = s > 0 ? n3 : n4;
    arm(p, s, -0.6 * trailZ + 0.9 * m * fl - 0.3 * (1 - k), 0.9 + 0.7 * q * fl - 0.6 * trailY, 0.3, 0.4 + 0.5 * sat(q) * fl + 0.3 * (1 - k), 0.3);
    leg(p, s, 0.4 * trailZ + 0.6 * q * fl - 0.2 * (1 - k), 0.2 + 0.3 * m * fl, 0.2, 0.3 + 0.7 * sat(m) * fl + 0.4 * (1 - k), 0.5);
  }
  p[C_LIK] = 0;
  a.expr = k > 0.3 ? 2 : 4;
}

// ------------------------------------------------------------------------------------------------
// One-shots
// ------------------------------------------------------------------------------------------------

/**
 * ONESHOTS[name] = {dur, mask: 'full'|'upper'|'add', fadeIn, fadeOut, fn(p, t, a)}.
 * 'upper' replaces the upper body (legs keep the base state), 'add' adds to the current pose.
 */
export const ONESHOTS = {
  punch: {
    dur: 0.42, mask: 'upper', fadeIn: 0.05, fadeOut: 0.12,
    fn(p, t, a) {
      // combo: jab (left), cross (right), hook (left), uppercut (right)
      const v = a.combo % 4;
      const s = v === 0 || v === 2 ? 1 : -1;
      const ext = smoothstep(0.02, 0.12, t) * (1 - smoothstep(0.2, 0.38, t));
      set3(p, C.spine, 0.06, -s * (0.25 + 0.3 * ext), 0);
      set3(p, C.chest, 0.04, -s * (0.2 + 0.3 * ext), 0);
      set3(p, C.neck, 0.05, s * 0.2, 0);
      set3(p, C.head, 0.1, s * 0.25, 0);
      // guard
      arm(p, -s, -0.75, 0.25, 0.4, 1.95, 1.6, 0, 0, 0.8);
      if (v === 2) arm(p, s, -0.6 - 0.35 * ext, 0.4 + 1.0 * ext, 0.5, 1.9 - 0.4 * ext, 1.6, 0, 0, 0.9);
      else if (v === 3) arm(p, s, -0.4 - 1.0 * ext, 0.15, 0.6, 2.0 - 0.6 * ext, 1.6, 0, 0, 1.2);
      else arm(p, s, -0.75 - 0.85 * ext, 0.25 - 0.15 * ext, 0.2 + 0.5 * ext, 1.95 - 1.9 * ext, 1.6, 0, 0, 0.6 + 0.8 * ext);
      clav(p, s, 0.02, 0.15 * ext);
      a.expr = 3;
    },
  },
  kick: {
    dur: 0.62, mask: 'full', fadeIn: 0.06, fadeOut: 0.16,
    fn(p, t, a) {
      const P = a.P;
      const ch = smoothstep(0.0, 0.18, t) * (1 - smoothstep(0.42, 0.6, t));
      const ext = smoothstep(0.14, 0.26, t) * (1 - smoothstep(0.32, 0.5, t));
      hipPos(p, 0.02, -0.04, -0.03 * ch);
      hips(p, -0.15 * ext, 0.2 * ch, 0);
      foot(p, 1, P.hipX + 0.02, P.ankleY, 0.0, 0);
      p[C_LIK] = 1;
      // the kicking leg overrides the IK with angles via legKick
      a.legFK = -1;
      leg(p, -1, -1.0 * ch - 0.6 * ext, 0.05, 0.1, 1.9 * ch - 1.7 * ext, 0.7 * ext + 0.2, 0);
      spine(p, -0.2 * ext + 0.08 * ch, -0.2 * ch, 0);
      head(p, 0.25 * ext, 0.1, 0);
      arm(p, 1, -0.5, 0.45, 0.3, 1.5, 1.5, 0, 0, 0.5);
      arm(p, -1, 0.3 * ext, 0.5, 0.3, 1.1, 1.5, 0, 0, 0.5);
      a.expr = 3;
    },
  },
  throw: {
    dur: 0.7, mask: 'upper', fadeIn: 0.06, fadeOut: 0.18,
    fn(p, t, a) {
      const wind = smoothstep(0.0, 0.25, t);
      const rel = smoothstep(0.25, 0.42, t);
      const fol = 1 - smoothstep(0.45, 0.7, t);
      set3(p, C.spine, -0.15 * wind + 0.35 * rel, 0.45 * wind - 0.75 * rel, 0);
      set3(p, C.chest, -0.1 * wind + 0.2 * rel, 0.3 * wind - 0.4 * rel, 0);
      set3(p, C.head, 0, -0.3 * wind + 0.5 * rel, 0);
      arm(p, -1, lerp(lerp(0.1, -2.6, wind), -1.1, rel), lerp(0.2, 0.55, wind), 0.4, lerp(lerp(0.3, 1.4, wind), 0.2, rel), lerp(1.4, 0.2, rel), 0.3 * wind, 0, 0.4);
      arm(p, 1, lerp(-1.0 * wind, 0.2, rel), 0.3, 0.3, 0.6, 0.5);
      void fol;
    },
  },
  reload: {
    dur: 1.25, mask: 'upper', fadeIn: 0.1, fadeOut: 0.18,
    fn(p, t, a) {
      const out = bump(t, 0.1, 0.65);
      const slam = bump(t, 0.6, 0.85);
      const rack = bump(t, 0.85, 1.15);
      set3(p, C.spine, 0.12, 0.25, 0);
      set3(p, C.chest, 0.08, 0.15, 0);
      set3(p, C.head, 0.4, -0.25, 0);
      arm(p, -1, -0.9, 0.35, 0.2, 1.4, 1.3, 0.2, 0.2, 0.4);
      arm(p, 1, -0.55 + 0.3 * out - 0.2 * slam, 0.0 + 0.2 * out, 0.4, 1.6 - 0.3 * out + 0.2 * rack, 1.1 - 0.6 * out, 0.3 * slam, 0, 0.8);
    },
  },
  wave: {
    dur: 1.6, mask: 'upper', fadeIn: 0.15, fadeOut: 0.25,
    fn(p, t, a) {
      const up = smoothstep(0, 0.3, t);
      const w = sin(t * 11) * up;
      arm(p, -1, -0.2 * up, 2.45 * up, 1.0 * up, 1.0 * up + 0.45 * w, 0.0, 0, 0.2 * w, 0.5 * up);
      clav(p, -1, 0.12 * up, 0);
      set3(p, C.head, 0, 0, -0.08 * up);
      a.expr = 1;
    },
  },
  point: {
    dur: 1.2, mask: 'upper', fadeIn: 0.12, fadeOut: 0.25,
    fn(p, t, a) {
      const k = smoothstep(0, 0.25, t);
      arm(p, -1, -1.45 * k, 0.08, 0.3, 0.05, 1.5 * k, 0, 0, 0.6);
      set3(p, C.chest, 0, 0.12 * k, 0);
      set3(p, C.head, 0.05, 0.15 * k, 0);
    },
  },
  cheer: {
    dur: 1.6, mask: 'upper', fadeIn: 0.12, fadeOut: 0.25,
    fn(p, t, a) {
      const c = t * 7;
      for (const s of SIDES) arm(p, s, -0.3, 2.5 * smoothstep(0, 0.2, t) + 0.2 * sin(c + s), 0.6, 0.4 + 0.3 * sat(-sin(c)), 1.5);
      set3(p, C.head, -0.2, 0, 0);
      a.expr = 1;
      a.mouthOpen = 1;
    },
  },
  pickUp: {
    dur: 1.0, mask: 'full', fadeIn: 0.12, fadeOut: 0.2,
    fn(p, t, a) {
      const k = bump(t, 0, 1.0);
      crouchBody(p, a, 0.9 * k, t);
      p[C.spine] += 0.25 * k;
      arm(p, -1, -1.1 * k, 0.15, 0.2, 0.3, lerp(0.3, 1.5, smoothstep(0.4, 0.55, t)), 0.2, 0, 0.3);
      arm(p, 1, -0.3 * k, 0.25, 0.2, 0.6, 0.4);
    },
  },
  openDoor: {
    dur: 0.9, mask: 'upper', fadeIn: 0.1, fadeOut: 0.2,
    fn(p, t, a) {
      const reach = smoothstep(0, 0.3, t);
      const pull = smoothstep(0.35, 0.75, t);
      arm(p, -1, -1.2 * reach + 0.5 * pull, 0.15 + 0.4 * pull, 0.5, 0.3 + 0.8 * pull, lerp(0.3, 1.4, reach), 0.2, 0, 0.6);
      set3(p, C.spine, 0.1 * reach, 0.2 * pull, 0);
    },
  },
  vault: {
    dur: 0.75, mask: 'full', fadeIn: 0.06, fadeOut: 0.15,
    fn(p, t, a) {
      const up = bump(t, 0, 0.75);
      const side = smoothstep(0.1, 0.4, t) * (1 - smoothstep(0.5, 0.75, t));
      hipPos(p, 0.12 * side, 0.3 * up, 0);
      hips(p, 0.25 * up, -0.4 * side, -0.35 * side);
      arm(p, -1, -1.1 * (1 - side) - 0.2, 0.2, 0.3, 0.3, 0.4, -0.8 * side);
      arm(p, 1, -0.8 - 0.7 * side, 0.6 * side, 0.3, 0.4, 0.4);
      leg(p, 1, -1.3 * up, 0.7 * side, 0, 1.3 * up, 0.5);
      leg(p, -1, -1.1 * up, 0.45 * side, 0, 1.1 * up + 0.2, 0.5);
      spine(p, 0.3 * up, 0.2 * side, 0);
      head(p, -0.2, 0, 0);
    },
  },
  getUp: { dur: 1.3, mask: 'full', fadeIn: 0.04, fadeOut: 0.15, fn: getUpPose },
  landRoll: {
    dur: 0.8, mask: 'full', fadeIn: 0.04, fadeOut: 0.15,
    fn(p, t, a) {
      const P = a.P;
      const u = smoothstep(0.05, 0.7, t);
      const tuck = bump(t, 0, 0.8);
      hipPos(p, 0, -0.55 * tuck, 0.3 * u - 0.1 * tuck);
      hips(p, (u < 0.5 ? u : u - 1) * TAU + 0.2 * tuck, 0, 0);
      spine(p, 0.6 * tuck, 0, 0);
      head(p, 0.6 * tuck, 0, 0);
      for (const s of SIDES) {
        arm(p, s, -1.2 * tuck, 0.4, 0.3, 1.6 * tuck, 1.3);
        leg(p, s, -1.6 * tuck, 0.1, 0, 2.2 * tuck, 0.4);
      }
      void P;
    },
  },
  land: {
    dur: 0.32, mask: 'full', fadeIn: 0.03, fadeOut: 0.14,
    fn(p, t, a) {
      POSES.land(p, t, a);
    },
  },
  jump: {
    dur: 0.4, mask: 'full', fadeIn: 0.05, fadeOut: 0.15,
    fn(p, t, a) {
      POSES.jump(p, t, a);
    },
  },
  hit: {
    dur: 0.45, mask: 'add', fadeIn: 0.03, fadeOut: 0.2,
    fn(p, t, a) {
      // additive flinch away from the hit direction (a.hitX, a.hitZ: local direction the blow travels)
      const k = smoothstep(0, 0.06, t) * (1 - smoothstep(0.12, 0.45, t));
      const hx = a.hitX;
      const hz = a.hitZ;
      add3(p, C.spine, 0.35 * hz * k, 0.25 * hx * k, -0.3 * hx * k);
      add3(p, C.chest, 0.25 * hz * k, 0.15 * hx * k, -0.25 * hx * k);
      add3(p, C.head, 0.4 * hz * k, 0.3 * hx * k, -0.35 * hx * k);
      for (const s of SIDES) {
        const o = s > 0 ? C.upperArmL : C.upperArmR;
        p[o] += -0.35 * k;
        p[o + 2] += s * 0.4 * k;
        p[(s > 0 ? C.lowerArmL : C.lowerArmR)] -= 0.5 * k;
      }
      a.expr = 3;
    },
  },
  stagger: { dur: 0.9, mask: 'full', fadeIn: 0.06, fadeOut: 0.2, fn: (p, t, a) => POSES.stagger(p, t, a) },
  die: { dur: 1.2, mask: 'full', fadeIn: 0.05, fadeOut: 0.1, fn: deathPose },
  shoot: {
    dur: 0.18, mask: 'add', fadeIn: 0.01, fadeOut: 0.08,
    fn(p, t, a) {
      const k = 1 - smoothstep(0, 0.18, t);
      add3(p, C.chest, -0.06 * k, 0, 0);
      add3(p, C.upperArmR, -0.12 * k, 0, 0);
      add3(p, C.upperArmL, -0.1 * k, 0, 0);
      add3(p, C.head, -0.05 * k, 0, 0);
    },
  },
};
ONESHOTS.hitFront = Object.assign({}, ONESHOTS.hit, { dirX: 0, dirZ: -1 });
ONESHOTS.hitBack = Object.assign({}, ONESHOTS.hit, { dirX: 0, dirZ: 1 });
ONESHOTS.hitLeft = Object.assign({}, ONESHOTS.hit, { dirX: -1, dirZ: 0 });
ONESHOTS.hitRight = Object.assign({}, ONESHOTS.hit, { dirX: 1, dirZ: 0 });
ONESHOTS.talk = { dur: 2.0, mask: 'upper', fadeIn: 0.2, fadeOut: 0.3, fn: (p, t, a) => POSES.talk(p, t, a) };
ONESHOTS.dance1 = { dur: 2.0, mask: 'full', fadeIn: 0.2, fadeOut: 0.3, fn: (p, t, a) => POSES.dance1(p, t, a) };

export { POSES };
