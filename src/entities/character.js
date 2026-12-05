// MUGEN CITY — procedural humanoid + animator (createCharacter, G.characters, ARCHITECTURE §9).
//
// FOUNDATION PLACEHOLDER — to be replaced by the `character` module (keep the API).
// A segmented capsule / box humanoid driven by procedural pose functions. Every state name of §9
// is accepted; poses cross-fade; `bone()` anchors, attach / detach, outfit colours and one-shots
// work. The look is deliberately simple.
//
// Conventions other modules rely on:
// * `group` has its origin at the feet and faces +Z (the character's left hand is at +X).
// * Seated states (`sit`, `drive`, `ride`) keep the origin at FLOOR level under the seat: the
//   hips sit ~0.3–0.55 m above the origin, so a vehicle seat position is the floor point.
// * `update(dt)` must be called once per rendered frame by the owner.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { RNG, hashString } from '../core/rng.js';

/** Every animation state name of ARCHITECTURE §9. */
export const CHARACTER_STATES = [
  'idle', 'walk', 'run', 'sprint', 'crouch', 'crouchWalk', 'jump', 'fall', 'land', 'climb', 'vault', 'swim',
  'swimIdle', 'dive', 'sit', 'drive', 'ride', 'punch', 'kick', 'aim1h', 'aim2h', 'shoot', 'reload', 'throw', 'carry',
  'push', 'hit', 'stagger', 'die', 'lie', 'getUp', 'handsUp', 'cower', 'flee', 'talk', 'phone', 'smoke', 'lean',
  'cheer', 'wave', 'point', 'dance1', 'dance2', 'dance3', 'parachute', 'glide', 'skydive', 'jetpack', 'grapple',
];

const SKIN_TONES = [0xf1c9a5, 0xe8b78f, 0xd9a47c, 0xc68e63, 0xf5d3b3, 0xdcae86];
const HAIR_COLORS = [0x17130f, 0x231a14, 0x2d221a, 0x3b2a1c, 0x101014, 0x5a4632, 0x8a8a8e];
const TOP_COLORS = [0x2f6fb5, 0xc0392b, 0xf2f2f0, 0x2c2f38, 0x3d9970, 0xe0a030, 0x7d5fb2, 0xd9d2c0, 0x1f8a9e, 0xe57fa6];
const BOTTOM_COLORS = [0x23304a, 0x2b2b30, 0x4a4338, 0x6b7280, 0x1c2a3a, 0x3a3f2c, 0x7a6a52];
const SHOE_COLORS = [0x1c1c1f, 0xf0f0f0, 0x4a3524, 0x8a1f1f, 0x2a3550];

/**
 * Appearance presets (placeholder set). Fields are merged over seed-based defaults:
 * {gender, build, height, skin, hair:{style, color}, outfit:{top, bottom, shoes, hat, glasses, bag}}.
 * Outfit values are colours (hex number / CSS string) or `{color}` objects; null removes a part.
 */
export const CHARACTER_PRESETS = {
  player: { gender: 'm', build: 1, height: 1.76, skin: 0xe8b78f, hair: { style: 'short', color: 0x17130f }, outfit: { top: 0xf2f2f0, bottom: 0x23304a, shoes: 0xc0392b, hat: null, bag: null } },
  civilian: {},
  civilian_m: { gender: 'm' },
  civilian_f: { gender: 'f' },
  business: { outfit: { top: 0x2a2d36, bottom: 0x23262e, shoes: 0x16161a } },
  business_m: { gender: 'm', outfit: { top: 0x23262e, bottom: 0x23262e, shoes: 0x16161a } },
  business_f: { gender: 'f', outfit: { top: 0x3a3f52, bottom: 0x2b2e3a, shoes: 0x16161a } },
  tourist: { outfit: { top: 0xe0a030, bottom: 0xd9d2c0, shoes: 0xf0f0f0, hat: 0xf2f2f0, bag: 0x7d5fb2 } },
  beachgoer: { outfit: { top: 0x36c5d6, bottom: 0xe57fa6, shoes: 0xe8b78f } },
  worker: { gender: 'm', outfit: { top: 0xe07b20, bottom: 0x34495e, shoes: 0x3a2a1c, hat: 0xf2c41d } },
  clerk: { outfit: { top: 0x2e9e6b, bottom: 0x2b2b30, shoes: 0x1c1c1f } },
  police: { gender: 'm', outfit: { top: 0x1f3a6e, bottom: 0x18233f, shoes: 0x101014, hat: 0x18233f } },
  swat: { gender: 'm', build: 1.15, outfit: { top: 0x1b1d22, bottom: 0x1b1d22, shoes: 0x101014, hat: 0x1b1d22 } },
  soldier: { gender: 'm', build: 1.12, outfit: { top: 0x4b5a34, bottom: 0x3d4a2a, shoes: 0x2a2418, hat: 0x3d4a2a } },
  medic: { outfit: { top: 0xf2f2f0, bottom: 0xd94a4a, shoes: 0xf0f0f0 } },
  firefighter: { gender: 'm', build: 1.12, outfit: { top: 0xc9a227, bottom: 0x2b2b30, shoes: 0x101014, hat: 0xc0392b } },
  gang_a: { gender: 'm', outfit: { top: 0x7b1fa2, bottom: 0x1c1c1f, shoes: 0xf0f0f0, hat: 0x7b1fa2 } },
  gang_b: { gender: 'm', outfit: { top: 0x2e7d32, bottom: 0x23262e, shoes: 0x1c1c1f, hat: 0x1c1c1f } },
};

// ------------------------------------------------------------------------------------------------
// Skeleton / pose channels
// ------------------------------------------------------------------------------------------------

const JOINTS = ['hips', 'spine', 'chest', 'head', 'armL', 'foreL', 'armR', 'foreR', 'legL', 'shinL', 'legR', 'shinR'];
const J = {};
JOINTS.forEach((n, i) => (J[n] = i * 3));
const BODY_Y = JOINTS.length * 3; // vertical offset of the whole body (m, scaled by height / 1.75)
const BODY_RX = BODY_Y + 1; // whole-body pitch about the hips (positive = face down)
const BODY_RZ = BODY_Y + 2; // whole-body roll
const NCH = BODY_Y + 3;

const HIP_Y = 0.93; // hip height of the 1.75 m reference skeleton

function rot(p, joint, x, y, z) {
  p[joint] = x;
  p[joint + 1] = y || 0;
  p[joint + 2] = z || 0;
}

function pulse(t, dur) {
  // 0 → 1 → 0 over `dur` seconds
  const u = t / dur;
  return u <= 0 || u >= 1 ? 0 : Math.sin(u * Math.PI);
}

function sat(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function armsDown(p, spread, bend) {
  rot(p, J.armL, 0.04, 0, spread);
  rot(p, J.armR, 0.04, 0, -spread);
  rot(p, J.foreL, -bend);
  rot(p, J.foreR, -bend);
}

function gait(p, ph, leg, arm, knee, elbow, lean, bob) {
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  rot(p, J.legL, -s * leg);
  rot(p, J.legR, s * leg);
  // the knee bends while its leg swings from back to front
  rot(p, J.shinL, (c > 0 ? c : 0) * knee + 0.1);
  rot(p, J.shinR, (c < 0 ? -c : 0) * knee + 0.1);
  rot(p, J.armL, s * arm, 0, 0.1);
  rot(p, J.armR, -s * arm, 0, -0.1);
  rot(p, J.foreL, -elbow);
  rot(p, J.foreR, -elbow);
  rot(p, J.spine, lean, s * 0.07, 0);
  rot(p, J.hips, 0, -s * 0.07, 0);
  p[BODY_Y] = -Math.abs(s) * bob;
}

function seated(p, hip, thigh, shin, spread) {
  p[BODY_Y] = -(HIP_Y - hip);
  rot(p, J.legL, -thigh, 0, spread);
  rot(p, J.legR, -thigh, 0, -spread);
  rot(p, J.shinL, shin);
  rot(p, J.shinR, shin);
}

function crouched(p, depth) {
  p[BODY_Y] = -0.36 * depth;
  rot(p, J.legL, -1.15 * depth, 0, 0.08);
  rot(p, J.legR, -1.15 * depth, 0, -0.08);
  rot(p, J.shinL, 1.9 * depth);
  rot(p, J.shinR, 1.9 * depth);
  rot(p, J.spine, 0.45 * depth);
}

/**
 * Pose functions: (p, t, a) fill the channel array `p` (pre-zeroed). t = seconds in the state,
 * a = {phase, speed, turn, lean, aimPitch, aimYaw}.
 */
const POSES = {
  idle(p, t) {
    const b = Math.sin(t * 1.6);
    armsDown(p, 0.09 + b * 0.008, 0.12);
    rot(p, J.spine, 0.02 + b * 0.012);
    rot(p, J.head, -0.02 - b * 0.01);
  },
  walk(p, t, a) {
    gait(p, a.phase, 0.48, 0.38, 0.9, 0.22, 0.05, 0.022);
  },
  run(p, t, a) {
    gait(p, a.phase, 0.85, 0.8, 1.5, 1.25, 0.2, 0.05);
  },
  sprint(p, t, a) {
    gait(p, a.phase, 1.05, 1.05, 1.8, 1.45, 0.32, 0.06);
  },
  flee(p, t, a) {
    gait(p, a.phase, 0.95, 0.5, 1.6, 0.6, 0.26, 0.055);
    p[J.armL + 2] = 1.3 + Math.sin(t * 13) * 0.4;
    p[J.armR + 2] = -1.3 + Math.cos(t * 12) * 0.4;
  },
  crouch(p) {
    crouched(p, 1);
    armsDown(p, 0.12, 0.7);
    rot(p, J.head, -0.3);
  },
  crouchWalk(p, t, a) {
    crouched(p, 0.85);
    const s = Math.sin(a.phase);
    p[J.legL] -= s * 0.32;
    p[J.legR] += s * 0.32;
    armsDown(p, 0.12, 0.8);
    rot(p, J.head, -0.3);
  },
  jump(p, t) {
    const k = sat(t / 0.15);
    rot(p, J.legL, -0.5 * k);
    rot(p, J.shinL, 0.9 * k);
    rot(p, J.legR, 0.15 * k);
    rot(p, J.shinR, 0.5 * k);
    rot(p, J.armL, -0.9 * k, 0, 0.35);
    rot(p, J.armR, -0.9 * k, 0, -0.35);
    rot(p, J.foreL, -0.5);
    rot(p, J.foreR, -0.5);
    rot(p, J.spine, 0.08);
  },
  fall(p, t) {
    const w = Math.sin(t * 9) * 0.12;
    rot(p, J.armL, -0.3, 0, 1.1 + w);
    rot(p, J.armR, -0.3, 0, -1.1 + w);
    rot(p, J.foreL, -0.35);
    rot(p, J.foreR, -0.35);
    rot(p, J.legL, -0.35 + w, 0, 0.12);
    rot(p, J.legR, 0.2 - w, 0, -0.12);
    rot(p, J.shinL, 0.55);
    rot(p, J.shinR, 0.4);
    rot(p, J.spine, 0.1);
  },
  land(p, t) {
    crouched(p, 0.7 * (1 - sat(t / 0.28)));
    armsDown(p, 0.3, 0.5);
  },
  climb(p, t) {
    const s = Math.sin(t * 5);
    rot(p, J.armL, -2.5 - s * 0.35, 0, 0.15);
    rot(p, J.armR, -2.5 + s * 0.35, 0, -0.15);
    rot(p, J.foreL, -0.5);
    rot(p, J.foreR, -0.5);
    rot(p, J.legL, -0.7 + s * 0.5);
    rot(p, J.legR, -0.7 - s * 0.5);
    rot(p, J.shinL, 1.1);
    rot(p, J.shinR, 1.1);
  },
  vault(p, t) {
    const k = pulse(t, 0.6);
    rot(p, J.armL, -1.3, 0, 0.2);
    rot(p, J.armR, -1.3, 0, -0.2);
    rot(p, J.legL, -1.3 * k, 0, 0.5 * k);
    rot(p, J.legR, -1.1 * k, 0, 0.3 * k);
    rot(p, J.shinL, 1.2 * k);
    rot(p, J.shinR, 1.2 * k);
    rot(p, J.spine, 0.5 * k);
    p[BODY_Y] = 0.25 * k;
  },
  swim(p, t) {
    const ph = t * 4.2;
    p[BODY_RX] = 1.32;
    p[BODY_Y] = -0.72;
    rot(p, J.armL, -2.9 + Math.sin(ph) * 1.2, 0, 0.25);
    rot(p, J.armR, -2.9 - Math.sin(ph) * 1.2, 0, -0.25);
    rot(p, J.legL, Math.sin(ph * 1.5) * 0.35);
    rot(p, J.legR, -Math.sin(ph * 1.5) * 0.35);
    rot(p, J.shinL, 0.25);
    rot(p, J.shinR, 0.25);
    rot(p, J.head, -0.95);
  },
  swimIdle(p, t) {
    const s = Math.sin(t * 2.6);
    rot(p, J.armL, -0.5, 0, 1.15 + s * 0.3);
    rot(p, J.armR, -0.5, 0, -1.15 - s * 0.3);
    rot(p, J.foreL, -0.4);
    rot(p, J.foreR, -0.4);
    rot(p, J.legL, s * 0.3, 0, 0.1);
    rot(p, J.legR, -s * 0.3, 0, -0.1);
    rot(p, J.shinL, 0.4);
    rot(p, J.shinR, 0.4);
    p[BODY_Y] = s * 0.03;
  },
  dive(p, t) {
    p[BODY_RX] = 1.75;
    p[BODY_Y] = -0.6;
    rot(p, J.armL, -3.0, 0, 0.1);
    rot(p, J.armR, -3.0, 0, -0.1);
    rot(p, J.legL, Math.sin(t * 7) * 0.3);
    rot(p, J.legR, -Math.sin(t * 7) * 0.3);
    rot(p, J.head, -0.6);
  },
  sit(p, t) {
    seated(p, 0.45, 1.5, 1.5, 0.08);
    rot(p, J.armL, -0.55, 0, 0.12);
    rot(p, J.armR, -0.55, 0, -0.12);
    rot(p, J.foreL, -0.75);
    rot(p, J.foreR, -0.75);
    rot(p, J.spine, -0.05 + Math.sin(t * 1.5) * 0.01);
  },
  drive(p, t, a) {
    seated(p, 0.3, 1.38, 0.62, 0.1);
    const st = a.turn || 0;
    rot(p, J.armL, -1.12 + st * 0.25, 0, -0.08);
    rot(p, J.armR, -1.12 - st * 0.25, 0, 0.08);
    rot(p, J.foreL, -0.5);
    rot(p, J.foreR, -0.5);
    rot(p, J.spine, -0.16, 0, st * 0.06);
    rot(p, J.head, 0.12, -st * 0.25, 0);
  },
  ride(p, t, a) {
    seated(p, 0.56, 1.0, 1.25, 0.26);
    const st = a.turn || 0;
    rot(p, J.armL, -1.05 + st * 0.2, 0, 0.18);
    rot(p, J.armR, -1.05 - st * 0.2, 0, -0.18);
    rot(p, J.foreL, -0.35);
    rot(p, J.foreR, -0.35);
    rot(p, J.spine, 0.36);
    rot(p, J.head, -0.3);
  },
  punch(p, t) {
    const k = pulse(t, 0.34);
    armsDown(p, 0.2, 1.5);
    rot(p, J.armL, -0.7, 0, 0.2);
    rot(p, J.armR, -0.7 - 0.9 * k, 0, -0.1);
    rot(p, J.foreR, -1.6 * (1 - k));
    rot(p, J.spine, 0.1, 0.5 * k, 0);
    rot(p, J.legL, -0.25);
    rot(p, J.legR, 0.25);
  },
  kick(p, t) {
    const k = pulse(t, 0.45);
    armsDown(p, 0.5, 0.8);
    rot(p, J.legR, -1.5 * k);
    rot(p, J.shinR, 0.9 * (1 - k) * k * 2);
    rot(p, J.spine, -0.25 * k);
    rot(p, J.legL, 0.1 * k);
  },
  aim1h(p, t, a) {
    armsDown(p, 0.1, 0.2);
    rot(p, J.armR, -1.5 + (a.aimPitch || 0), 0, 0.05);
    rot(p, J.foreR, -0.06);
    rot(p, J.spine, 0, 0.25, 0);
    rot(p, J.head, 0, -0.25, 0);
  },
  aim2h(p, t, a) {
    const ap = a.aimPitch || 0;
    rot(p, J.armR, -1.45 + ap, 0, 0.22);
    rot(p, J.foreR, -0.15);
    rot(p, J.armL, -1.3 + ap, 0, -0.5);
    rot(p, J.foreL, -0.55);
    rot(p, J.spine, 0.06, 0.3, 0);
    rot(p, J.head, 0, -0.3, 0);
    rot(p, J.legL, -0.15);
    rot(p, J.legR, 0.15);
  },
  shoot(p, t, a) {
    POSES.aim2h(p, t, a);
    const k = Math.max(0, 1 - t / 0.12);
    p[J.armR] += 0.14 * k;
    p[J.armL] += 0.14 * k;
    p[J.spine] -= 0.05 * k;
  },
  reload(p, t) {
    const s = Math.sin(t * 9);
    rot(p, J.armR, -0.9, 0, 0.3);
    rot(p, J.foreR, -1.2);
    rot(p, J.armL, -0.7 + s * 0.15, 0, -0.35);
    rot(p, J.foreL, -1.4 + s * 0.2);
    rot(p, J.head, 0.3);
  },
  throw(p, t) {
    const u = sat(t / 0.5);
    armsDown(p, 0.15, 0.3);
    rot(p, J.armR, -3.0 + 2.2 * u * u, 0, -0.2);
    rot(p, J.foreR, -0.9 * (1 - u));
    rot(p, J.spine, -0.2 + 0.45 * u, 0.4 - 0.7 * u, 0);
  },
  carry(p, t, a) {
    if (a.speed > 0.3) gait(p, a.phase, 0.42, 0, 0.8, 0, 0.02, 0.02);
    rot(p, J.armL, -1.05, 0, -0.25);
    rot(p, J.armR, -1.05, 0, 0.25);
    rot(p, J.foreL, -0.75);
    rot(p, J.foreR, -0.75);
  },
  push(p, t, a) {
    gait(p, a.phase, 0.4, 0, 0.8, 0, 0.42, 0.02);
    rot(p, J.armL, -1.25, 0, 0.1);
    rot(p, J.armR, -1.25, 0, -0.1);
    rot(p, J.foreL, -0.3);
    rot(p, J.foreR, -0.3);
  },
  hit(p, t) {
    const k = Math.max(0, 1 - t / 0.35);
    armsDown(p, 0.35 * k + 0.1, 0.5);
    rot(p, J.spine, -0.4 * k, 0.2 * k, 0);
    rot(p, J.head, -0.35 * k);
    rot(p, J.legL, 0.15 * k);
  },
  stagger(p, t) {
    const s = Math.sin(t * 6);
    armsDown(p, 0.6 + s * 0.3, 0.4);
    rot(p, J.spine, 0.2 + s * 0.15, 0, s * 0.15);
    rot(p, J.legL, s * 0.3);
    rot(p, J.legR, -s * 0.3);
    rot(p, J.shinL, 0.3);
    rot(p, J.shinR, 0.3);
    p[BODY_RZ] = s * 0.08;
  },
  die(p, t) {
    const u = sat(t / 0.7);
    const e = u * u * (3 - 2 * u);
    p[BODY_RX] = -1.5 * e;
    p[BODY_Y] = -(HIP_Y - 0.13) * e;
    rot(p, J.armL, -0.3 * e, 0, 0.9 * e + 0.1);
    rot(p, J.armR, -0.2 * e, 0, -0.7 * e - 0.1);
    rot(p, J.legL, -0.15 * e, 0, 0.18 * e);
    rot(p, J.legR, 0.05 * e, 0, -0.14 * e);
    rot(p, J.shinL, 0.3 * (1 - e));
    rot(p, J.head, -0.2 * e, 0.4 * e, 0);
  },
  lie(p) {
    POSES.die(p, 10);
  },
  getUp(p, t) {
    const u = 1 - sat(t / 1.1);
    POSES.die(p, u * 0.7);
    const mid = Math.sin(sat(t / 1.1) * Math.PI);
    p[J.legL] -= 0.9 * mid;
    p[J.shinL] += 1.4 * mid;
    p[J.spine] += 0.5 * mid;
  },
  handsUp(p, t) {
    rot(p, J.armL, 0, 0, 2.7);
    rot(p, J.armR, 0, 0, -2.7);
    rot(p, J.foreL, 0, 0, -0.5);
    rot(p, J.foreR, 0, 0, 0.5);
    rot(p, J.spine, -0.04 + Math.sin(t * 10) * 0.006);
  },
  cower(p, t) {
    crouched(p, 0.95);
    rot(p, J.armL, -2.2, 0, 0.3);
    rot(p, J.armR, -2.2, 0, -0.3);
    rot(p, J.foreL, -1.9);
    rot(p, J.foreR, -1.9);
    rot(p, J.head, 0.5 + Math.sin(t * 18) * 0.02);
    p[J.spine] += 0.25;
  },
  talk(p, t) {
    POSES.idle(p, t);
    const s = Math.sin(t * 3.1);
    rot(p, J.armR, -0.5 - s * 0.15, 0, -0.15);
    rot(p, J.foreR, -1.2 + Math.sin(t * 5.3) * 0.25);
    rot(p, J.head, Math.sin(t * 2.3) * 0.06, Math.sin(t * 1.7) * 0.1, 0);
  },
  phone(p, t) {
    POSES.idle(p, t);
    rot(p, J.armR, -0.75, 0, -0.35);
    rot(p, J.foreR, -2.25);
    rot(p, J.head, 0.05, -0.12, -0.08);
  },
  smoke(p, t) {
    POSES.idle(p, t);
    const k = sat(Math.sin(t * 0.9) * 2);
    rot(p, J.armR, -0.5 * k, 0, -0.2);
    rot(p, J.foreR, -0.5 - 1.8 * k);
  },
  lean(p, t) {
    armsDown(p, 0.1, 1.5);
    rot(p, J.armL, -0.3, 0, -0.3);
    rot(p, J.armR, -0.3, 0, 0.3);
    rot(p, J.spine, -0.14);
    rot(p, J.legL, -0.5);
    rot(p, J.shinL, 1.1);
    rot(p, J.head, 0.1 + Math.sin(t * 1.2) * 0.02);
  },
  cheer(p, t) {
    const s = Math.sin(t * 9);
    rot(p, J.armL, 0, 0, 2.6 + s * 0.25);
    rot(p, J.armR, 0, 0, -2.6 + s * 0.25);
    rot(p, J.foreL, -0.3);
    rot(p, J.foreR, -0.3);
    p[BODY_Y] = Math.abs(s) * 0.05;
    rot(p, J.spine, -0.08);
  },
  wave(p, t) {
    POSES.idle(p, t);
    rot(p, J.armR, 0, 0, -2.5);
    rot(p, J.foreR, 0, 0, 0.45 + Math.sin(t * 9) * 0.5);
    rot(p, J.head, 0, 0, -0.06);
  },
  point(p, t) {
    POSES.idle(p, t);
    rot(p, J.armR, -1.5, 0, -0.05);
    rot(p, J.foreR, -0.03);
  },
  dance1(p, t) {
    const s = Math.sin(t * 6.5);
    const c = Math.cos(t * 6.5);
    rot(p, J.hips, 0, s * 0.3, s * 0.1);
    rot(p, J.spine, 0.05, -s * 0.35, 0);
    rot(p, J.armL, -0.9 + c * 0.5, 0, 0.5);
    rot(p, J.armR, -0.9 - c * 0.5, 0, -0.5);
    rot(p, J.foreL, -1.3);
    rot(p, J.foreR, -1.3);
    rot(p, J.legL, -0.15 - s * 0.18);
    rot(p, J.legR, -0.15 + s * 0.18);
    rot(p, J.shinL, 0.35 + s * 0.2);
    rot(p, J.shinR, 0.35 - s * 0.2);
    p[BODY_Y] = -0.04 - Math.abs(c) * 0.04;
  },
  dance2(p, t) {
    const s = Math.sin(t * 5);
    rot(p, J.armL, 0, 0, 1.6 + s * 1.0);
    rot(p, J.armR, 0, 0, -1.6 + s * 1.0);
    rot(p, J.spine, 0, 0, s * 0.22);
    rot(p, J.legL, 0, 0, 0.18 + s * 0.1);
    rot(p, J.legR, 0, 0, -0.18 + s * 0.1);
    p[BODY_Y] = Math.abs(Math.sin(t * 10)) * 0.06;
  },
  dance3(p, t) {
    const s = Math.sin(t * 8);
    crouched(p, 0.35 + s * 0.15);
    rot(p, J.armL, -1.4 + s * 0.6, 0, 0.3);
    rot(p, J.armR, -1.4 - s * 0.6, 0, -0.3);
    rot(p, J.foreL, -1.0);
    rot(p, J.foreR, -1.0);
    rot(p, J.head, 0, s * 0.3, 0);
  },
  parachute(p, t) {
    const s = Math.sin(t * 1.8) * 0.06;
    rot(p, J.armL, 0, 0, 2.45);
    rot(p, J.armR, 0, 0, -2.45);
    rot(p, J.foreL, 0, 0, -0.5);
    rot(p, J.foreR, 0, 0, 0.5);
    rot(p, J.legL, -0.2 + s);
    rot(p, J.legR, -0.1 - s);
    rot(p, J.shinL, 0.35);
    rot(p, J.shinR, 0.3);
    p[BODY_RZ] = s;
  },
  glide(p) {
    p[BODY_RX] = 1.35;
    p[BODY_Y] = -0.5;
    rot(p, J.armL, 0, 0, 1.45);
    rot(p, J.armR, 0, 0, -1.45);
    rot(p, J.legL, 0.05, 0, 0.22);
    rot(p, J.legR, 0.05, 0, -0.22);
    rot(p, J.head, -1.0);
  },
  skydive(p, t) {
    const s = Math.sin(t * 7) * 0.05;
    p[BODY_RX] = 1.4;
    p[BODY_Y] = -0.5;
    rot(p, J.armL, 0.4, 0, 1.25 + s);
    rot(p, J.armR, 0.4, 0, -1.25 - s);
    rot(p, J.foreL, -0.8);
    rot(p, J.foreR, -0.8);
    rot(p, J.legL, 0.35, 0, 0.3);
    rot(p, J.legR, 0.35, 0, -0.3);
    rot(p, J.shinL, 0.8 + s);
    rot(p, J.shinR, 0.8 - s);
    rot(p, J.head, -0.9);
  },
  jetpack(p, t) {
    const s = Math.sin(t * 5) * 0.04;
    armsDown(p, 0.4, 0.5);
    rot(p, J.legL, 0.2 + s);
    rot(p, J.legR, 0.1 - s);
    rot(p, J.shinL, 0.4);
    rot(p, J.shinR, 0.5);
    rot(p, J.spine, 0.12);
  },
  grapple(p, t) {
    armsDown(p, 0.15, 0.3);
    rot(p, J.armR, -2.5, 0, -0.1);
    rot(p, J.legL, -0.5);
    rot(p, J.shinL, 0.9);
    rot(p, J.legR, 0.3);
    rot(p, J.shinR, 0.4);
  },
};

/** default one-shot durations (seconds) */
const ONE_SHOT_SEC = {
  punch: 0.36, kick: 0.48, throw: 0.55, reload: 1.2, wave: 1.6, hit: 0.38, land: 0.28, shoot: 0.16, vault: 0.6,
  getUp: 1.15, cheer: 1.6, point: 1.0, stagger: 0.9, die: 0.8, jump: 0.4,
};
/** step cadence (rad / s per m/s of speed) for the locomotion states */
const CADENCE = { walk: 4.6, run: 2.6, sprint: 2.3, crouchWalk: 5.2, flee: 2.5, carry: 4.6, push: 5.5 };

// ------------------------------------------------------------------------------------------------
// Shared geometry
// ------------------------------------------------------------------------------------------------

let GEO = null;
function geometries() {
  if (GEO) return GEO;
  const limb = (r, len, seg) => {
    // capsule hanging down from the joint origin
    const g = new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 2), 3, seg);
    g.translate(0, -len / 2, 0);
    return g;
  };
  const fore = limb(0.043, 0.27, 7);
  const hand = new THREE.SphereGeometry(0.05, 7, 5);
  hand.translate(0, -0.3, 0);
  GEO = {
    pelvis: new THREE.BoxGeometry(0.33, 0.2, 0.2).translate(0, 0.02, 0),
    torso: new THREE.CapsuleGeometry(0.15, 0.25, 3, 10).scale(1.18, 1, 0.74).translate(0, 0.28, 0),
    head: new THREE.SphereGeometry(0.115, 12, 9).scale(0.92, 1.08, 1).translate(0, 0.13, 0.008),
    hairShort: new THREE.SphereGeometry(0.122, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.94, 1.08, 1.03).translate(0, 0.135, -0.004),
    hairLong: new THREE.CapsuleGeometry(0.122, 0.13, 3, 10).scale(0.95, 1, 0.7).translate(0, 0.1, -0.06),
    hat: new THREE.CylinderGeometry(0.118, 0.128, 0.09, 12).translate(0, 0.225, 0),
    brim: new THREE.BoxGeometry(0.2, 0.016, 0.12).translate(0, 0.19, 0.14),
    upperArm: limb(0.052, 0.29, 7),
    forearm: fore,
    hand,
    thigh: limb(0.078, 0.44, 8),
    shin: limb(0.06, 0.43, 8),
    shoe: new THREE.BoxGeometry(0.1, 0.075, 0.25).translate(0, -0.425, 0.045),
    bag: new THREE.BoxGeometry(0.26, 0.3, 0.12).translate(0, 0.27, -0.16),
    glasses: new THREE.BoxGeometry(0.2, 0.035, 0.03).translate(0, 0.15, 0.105),
  };
  return GEO;
}

function colorOf(v, fallback) {
  if (v === null || v === undefined || v === false) return fallback;
  if (typeof v === 'object') return v.color !== undefined ? v.color : fallback;
  return v;
}

function mat(color, rough) {
  return G.materials.solid(color, { roughness: rough });
}

function resolveAppearance(opts) {
  const o = opts || {};
  let preset = o.preset;
  if (typeof preset === 'string') preset = CHARACTER_PRESETS[preset] || null;
  const seed = o.seed !== undefined ? (typeof o.seed === 'string' ? hashString(o.seed) : o.seed >>> 0) : (Math.random() * 0xffffffff) >>> 0;
  const rng = new RNG(seed || 1);
  const pick = (k) => (o[k] !== undefined ? o[k] : preset && preset[k] !== undefined ? preset[k] : undefined);
  const gender = pick('gender') || (rng.chance(0.5) ? 'm' : 'f');
  const base = {
    seed,
    preset: typeof o.preset === 'string' ? o.preset : null,
    gender,
    build: pick('build') || (gender === 'm' ? rng.range(0.95, 1.12) : rng.range(0.86, 1.0)),
    height: pick('height') || (gender === 'm' ? rng.range(1.66, 1.84) : rng.range(1.54, 1.7)),
    skin: pick('skin') !== undefined ? pick('skin') : rng.pick(SKIN_TONES),
    hair: { style: gender === 'f' ? (rng.chance(0.7) ? 'long' : 'short') : rng.chance(0.08) ? 'bald' : 'short', color: rng.pick(HAIR_COLORS) },
    outfit: { top: rng.pick(TOP_COLORS), bottom: rng.pick(BOTTOM_COLORS), shoes: rng.pick(SHOE_COLORS), hat: null, glasses: rng.chance(0.12), bag: null },
  };
  if (preset && preset.hair) Object.assign(base.hair, preset.hair);
  if (o.hair) Object.assign(base.hair, o.hair);
  if (preset && preset.outfit) Object.assign(base.outfit, preset.outfit);
  if (o.outfit) Object.assign(base.outfit, o.outfit);
  return base;
}

// ------------------------------------------------------------------------------------------------
// createCharacter
// ------------------------------------------------------------------------------------------------

/**
 * createCharacter({seed, gender, build, height, skin, hair:{style, color}, outfit:{top, bottom,
 * shoes, hat, glasses, bag}, preset, lod}) → character (ARCHITECTURE §9):
 *   {group, height, radius, state, setState(name, params), setParams(params), update(dt),
 *    playOneShot(name, {onDone, duration}), bone(name), attach(obj, boneName), detach(obj),
 *    setOutfit(partial), setAppearance(partial), getAppearance(), setLOD(level), setVisible(v),
 *    ragdollPose(t), setPoseFromRagdoll(data), dispose()}
 * `preset` is a CHARACTER_PRESETS key or a partial appearance object. The group is NOT added to
 * the scene — the owner parents it and calls `update(dt)` every frame.
 * @param {object} [opts]
 * @returns {object}
 */
export function createCharacter(opts) {
  const geo = geometries();
  const app = resolveAppearance(opts);
  const scale = app.height / 1.75;

  const group = new THREE.Group();
  group.name = 'character';
  const body = new THREE.Group(); // whole-body offset / pitch / roll, pivot at the hips
  body.position.y = HIP_Y;
  const rig = new THREE.Group();
  rig.scale.setScalar(scale);
  rig.add(body);
  group.add(rig);

  const joints = [];
  const mk = (parent, x, y, z) => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  const w = app.build;
  const hips = mk(body, 0, 0, 0);
  const spine = mk(hips, 0, 0.08, 0);
  const chest = mk(spine, 0, 0.4, 0);
  const head = mk(chest, 0, 0.1, 0);
  const armL = mk(chest, 0.2 * w, 0.02, 0);
  const foreL = mk(armL, 0, -0.29, 0);
  const armR = mk(chest, -0.2 * w, 0.02, 0);
  const foreR = mk(armR, 0, -0.29, 0);
  const legL = mk(hips, 0.095 * w, -0.02, 0);
  const shinL = mk(legL, 0, -0.44, 0);
  const legR = mk(hips, -0.095 * w, -0.02, 0);
  const shinR = mk(legR, 0, -0.44, 0);
  joints.push(hips, spine, chest, head, armL, foreL, armR, foreR, legL, shinL, legR, shinR);

  const anchors = {
    hips,
    spine,
    chest,
    head: mk(head, 0, 0.13, 0),
    handL: mk(foreL, 0, -0.3, 0),
    handR: mk(foreR, 0, -0.3, 0),
    footL: mk(shinL, 0, -0.44, 0.04),
    footR: mk(shinR, 0, -0.44, 0.04),
    root: group,
  };

  const meshes = {};
  const addMesh = (key, parent, geometry, sx) => {
    const m = new THREE.Mesh(geometry, null);
    m.castShadow = true;
    m.receiveShadow = false;
    if (sx) m.scale.x = sx;
    parent.add(m);
    meshes[key] = m;
    return m;
  };
  addMesh('pelvis', hips, geo.pelvis, w);
  addMesh('torso', spine, geo.torso, w);
  addMesh('head', head, geo.head);
  addMesh('hair', head, geo.hairShort);
  addMesh('hat', head, geo.hat);
  addMesh('brim', head, geo.brim);
  addMesh('glasses', head, geo.glasses);
  addMesh('bag', spine, geo.bag);
  addMesh('upperArmL', armL, geo.upperArm, w);
  addMesh('upperArmR', armR, geo.upperArm, w);
  addMesh('forearmL', foreL, geo.forearm);
  addMesh('forearmR', foreR, geo.forearm);
  addMesh('handL', foreL, geo.hand);
  addMesh('handR', foreR, geo.hand);
  addMesh('thighL', legL, geo.thigh, w);
  addMesh('thighR', legR, geo.thigh, w);
  addMesh('shinL', shinL, geo.shin);
  addMesh('shinR', shinR, geo.shin);
  addMesh('shoeL', shinL, geo.shoe);
  addMesh('shoeR', shinR, geo.shoe);

  function applyAppearance() {
    const o = app.outfit;
    const skin = mat(app.skin, 0.7);
    const top = mat(colorOf(o.top, 0xdddddd), 0.85);
    const bottom = mat(colorOf(o.bottom, 0x333844), 0.85);
    const shoes = mat(colorOf(o.shoes, 0x1c1c1f), 0.6);
    const hair = mat(colorOf(app.hair.color, 0x17130f), 0.8);
    meshes.head.material = meshes.forearmL.material = meshes.forearmR.material = meshes.handL.material = meshes.handR.material = skin;
    meshes.torso.material = meshes.upperArmL.material = meshes.upperArmR.material = top;
    meshes.pelvis.material = meshes.thighL.material = meshes.thighR.material = meshes.shinL.material = meshes.shinR.material = bottom;
    meshes.shoeL.material = meshes.shoeR.material = shoes;
    meshes.hair.material = hair;
    meshes.hair.geometry = app.hair.style === 'long' ? geo.hairLong : geo.hairShort;
    const hatColor = colorOf(o.hat, null);
    meshes.hair.visible = app.hair.style !== 'bald' && (hatColor === null || app.hair.style === 'long');
    meshes.hat.visible = meshes.brim.visible = hatColor !== null;
    if (hatColor !== null) meshes.hat.material = meshes.brim.material = mat(hatColor, 0.8);
    meshes.glasses.visible = !!o.glasses;
    if (o.glasses) meshes.glasses.material = mat(colorOf(o.glasses === true ? 0x15161a : o.glasses, 0x15161a), 0.3);
    const bagColor = colorOf(o.bag, null);
    meshes.bag.visible = bagColor !== null;
    if (bagColor !== null) meshes.bag.material = mat(bagColor, 0.9);
  }
  applyAppearance();

  // ---- animation state --------------------------------------------------------------------
  const from = new Float32Array(NCH);
  const to = new Float32Array(NCH);
  const cur = new Float32Array(NCH);
  const params = { phase: 0, speed: 0, turn: 0, lean: 0, aimPitch: 0, aimYaw: 0, lookAt: null };
  let stateTime = 0;
  let fade = 1;
  let fadeTime = 0.18;
  let oneShot = null;
  let lod = (opts && opts.lod) || 0;
  let disposed = false;

  function beginFade(seconds) {
    from.set(cur);
    fade = 0;
    fadeTime = seconds > 0 ? seconds : 0.0001;
  }

  function applyPose() {
    for (let i = 0; i < joints.length; i++) {
      const k = i * 3;
      joints[i].rotation.set(cur[k], cur[k + 1], cur[k + 2]);
    }
    body.position.y = HIP_Y + cur[BODY_Y];
    body.rotation.set(cur[BODY_RX], 0, cur[BODY_RZ] + params.lean * 0.3);
  }

  const character = {
    group,
    height: app.height,
    radius: 0.3 * Math.max(0.9, w),
    /** current base state name */
    state: 'idle',

    /**
     * setState(name, params?) — switches the animation state with a cross-fade (`params.fade`
     * seconds, default 0.18). Unknown names fall back to 'idle'. Extra params are merged like
     * setParams().
     */
    setState(name, p) {
      if (!POSES[name]) name = 'idle';
      if (p) this.setParams(p);
      if (name === this.state) return;
      this.state = name;
      stateTime = 0;
      if (!oneShot) beginFade(p && p.fade !== undefined ? p.fade : 0.18);
    },

    /** setParams({speed, turn, lean, aimPitch, aimYaw, lookAt}) — continuous animation inputs. */
    setParams(p) {
      if (!p) return;
      if (p.speed !== undefined) params.speed = p.speed;
      if (p.turn !== undefined) params.turn = p.turn;
      if (p.lean !== undefined) params.lean = p.lean;
      if (p.aimPitch !== undefined) params.aimPitch = p.aimPitch;
      if (p.aimYaw !== undefined) params.aimYaw = p.aimYaw;
      if (p.lookAt !== undefined) params.lookAt = p.lookAt;
    },

    /** update(dt) — advances the animation and writes the pose to the skeleton. */
    update(dt) {
      if (disposed || !(dt >= 0)) return;
      stateTime += dt;
      let name = this.state;
      let t = stateTime;
      if (oneShot) {
        oneShot.t += dt;
        if (oneShot.t >= oneShot.dur) {
          const done = oneShot.onDone;
          oneShot = null;
          beginFade(0.14);
          if (typeof done === 'function') {
            try {
              done();
            } catch (err) {
              G.reportError(err, 'characters', 'oneShot.onDone');
            }
          }
        } else {
          name = oneShot.name;
          t = oneShot.t;
        }
      }
      const cadence = CADENCE[name];
      if (cadence) params.phase += dt * Math.max(1.2, Math.abs(params.speed)) * cadence;
      to.fill(0);
      POSES[name](to, t, params);
      if (params.aimYaw) to[J.head + 1] += Math.max(-1.1, Math.min(1.1, params.aimYaw));
      if (fade < 1) {
        fade = Math.min(1, fade + dt / fadeTime);
        const k = fade * fade * (3 - 2 * fade);
        for (let i = 0; i < NCH; i++) cur[i] = from[i] + (to[i] - from[i]) * k;
      } else {
        cur.set(to);
      }
      applyPose();
    },

    /**
     * playOneShot(name, {onDone, duration}) — plays a state once on top of the base state
     * (punch, kick, throw, reload, wave, hit ...) then returns to it and calls onDone.
     */
    playOneShot(name, o) {
      if (!POSES[name]) name = 'idle';
      beginFade(0.08);
      oneShot = { name, t: 0, dur: (o && o.duration > 0 ? o.duration : ONE_SHOT_SEC[name]) || 0.8, onDone: o && o.onDone };
    },

    /** bone(name) → Object3D anchor: head, chest, hips, spine, handR, handL, footR, footL. */
    bone(name) {
      return anchors[name] || anchors.root;
    },

    /** attach(obj, boneName) — parents an object to a bone anchor. */
    attach(obj, boneName) {
      if (obj) this.bone(boneName).add(obj);
    },

    /** detach(obj) — removes an attached object from the skeleton. */
    detach(obj) {
      if (obj && obj.parent) obj.parent.remove(obj);
    },

    /** setOutfit(partial) — merges outfit parts ({top, bottom, shoes, hat, glasses, bag}). */
    setOutfit(partial) {
      if (!partial) return;
      Object.assign(app.outfit, partial);
      applyAppearance();
    },

    /** setAppearance(partial) — merges {skin, hair, outfit, build, gender} (height is fixed). */
    setAppearance(partial) {
      if (!partial) return;
      if (partial.skin !== undefined) app.skin = partial.skin;
      if (partial.gender !== undefined) app.gender = partial.gender;
      if (partial.hair) Object.assign(app.hair, partial.hair);
      if (partial.outfit) Object.assign(app.outfit, partial.outfit);
      applyAppearance();
    },

    /** getAppearance() → plain copy of the current appearance. */
    getAppearance() {
      return {
        seed: app.seed, preset: app.preset, gender: app.gender, build: app.build, height: app.height, skin: app.skin,
        hair: Object.assign({}, app.hair), outfit: Object.assign({}, app.outfit),
      };
    },

    /** setLOD(level) — 0 full, 1 reduced (placeholder: hides small parts). */
    setLOD(level) {
      lod = level | 0;
      const near = lod === 0;
      meshes.handL.visible = meshes.handR.visible = near;
      meshes.glasses.visible = near && !!app.outfit.glasses;
      meshes.brim.visible = near && meshes.hat.visible;
    },

    /** lod → current LOD level. */
    get lod() {
      return lod;
    },

    setVisible(v) {
      group.visible = !!v;
    },

    /** ragdollPose(t) — optional hook (placeholder: blends towards the lying pose). */
    ragdollPose(t) {
      to.fill(0);
      POSES.die(to, sat(t) * 0.7);
      cur.set(to);
      applyPose();
    },

    /** setPoseFromRagdoll(data) — optional hook (placeholder: no-op). */
    setPoseFromRagdoll() {},

    /** true while a one-shot animation is playing */
    get busy() {
      return !!oneShot;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      oneShot = null;
      if (group.parent) group.parent.remove(group);
    },
  };

  // start in a valid pose
  POSES.idle(cur, 0, params);
  applyPose();
  if (lod) character.setLOD(lod);
  return character;
}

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
});

export default characters;
