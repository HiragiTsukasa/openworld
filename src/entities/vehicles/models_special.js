// MUGEN CITY — placeholder models for boats, aircraft, armour and special vehicles.
//
// FOUNDATION PLACEHOLDER — to be replaced by the `vspecial-model` module. Simple but distinct
// shapes with the moving parts class controllers expect: parts.rotor / tailRotor (helicopters),
// parts.propeller (aeroplanes, spins about Z), parts.turret (yaw) → parts.barrel (pitch) for
// armour. Blueprints are cached per vehicle id.

import { newBlueprint, instantiate, sideProfile, topProfile, box, cyl, ellipsoid, addWheel, boxCollider, Kit } from './modelkit.js';
import { finishSpecial, instantiateSpecial, newSx } from './models_special_kit.js';
import { buildSpeedboat, buildJetski, buildFishing, buildYacht } from './models_boats.js';
import { buildHeli as buildHeliKit, buildPropPlane, buildJet } from './models_air.js';
import { buildTank, buildApc } from './models_armor.js';
import { buildHover as buildHoverKit, buildUfo as buildUfoKit } from './models_future.js';

const cache = new Map();

function buildBoat(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const W = d.width;
  const H = d.height;
  const body = def.flags.body;
  const hullH = body === 'jetski' ? H * 0.5 : body === 'speedboat' ? H * 0.55 : body === 'fishing' ? H * 0.42 : H * 0.42;
  const bow = L * (body === 'yacht' ? 0.22 : 0.16);
  const outline = [[-W * 0.46, -L / 2], [W * 0.46, -L / 2], [W / 2, -L * 0.2], [W / 2, bow], [W * 0.2, L / 2 - 0.25], [0, L / 2], [-W * 0.2, L / 2 - 0.25], [-W / 2, bow], [-W / 2, -L * 0.2]];
  bp.paint.push(topProfile(outline, 0, hullH, Math.min(0.25, hullH * 0.3)));
  const deck = outline.map((p) => [p[0] * 0.9, p[1] * 0.96]);
  bp.second.push(topProfile(deck, hullH - 0.02, 0.06, 0.02));
  bp.secondColor = 0xe9e6dc;
  const floor = def.seats[0].y;
  if (body === 'jetski') {
    bp.trim.push(box(0.34, 0.14, L * 0.42, 0, floor + 0.3, -L * 0.14));
    bp.paint.push(sideProfile([[0.1, hullH], [0.2, H - 0.08], [0.55, H - 0.1], [L / 2 - 0.5, hullH]], 0.4, 0.05));
    bp.trim.push(box(0.6, 0.04, 0.04, 0, H - 0.03, 0.3));
  } else if (body === 'speedboat') {
    bp.glass.push(sideProfile([[0.25, hullH], [0.0, H - 0.05], [0.12, H - 0.05], [0.75, hullH]], W * 0.8, 0.02));
    bp.trim.push(box(W * 0.5, 0.5, 0.6, 0, hullH + 0.2, -L / 2 + 0.5));
    for (const s of def.seats) bp.trim.push(box(0.5, 0.5, 0.12, s.x, hullH + 0.2, s.z - 0.35));
  } else if (body === 'fishing') {
    bp.second.push(box(W * 0.56, H - hullH - 0.7, 2.6, 0, hullH + (H - hullH - 0.7) / 2, 0.6));
    bp.glass.push(box(W * 0.57, 0.6, 2.2, 0, H - 1.25, 0.75));
    bp.paint.push(box(W * 0.62, 0.08, 3.0, 0, H - 0.66, 0.6));
    bp.metal.push(cyl(0.05, 0.05, 2.6, 'y', 0, hullH + 1.3, -L * 0.3, 6), box(0.06, 0.06, 2.2, 0, hullH + 2.2, -L * 0.2));
    boxCollider(bp, W * 0.28, (H - hullH - 0.7) / 2, 1.3, 0, hullH + (H - hullH - 0.7) / 2, 0.6);
  } else {
    // yacht: two-tier superstructure
    bp.second.push(box(W * 0.74, 1.5, L * 0.5, 0, hullH + 0.75, -L * 0.04), box(W * 0.56, 1.2, L * 0.26, 0, hullH + 2.1, -L * 0.08));
    bp.glass.push(box(W * 0.75, 0.6, L * 0.44, 0, hullH + 0.95, -L * 0.03), box(W * 0.57, 0.55, L * 0.22, 0, hullH + 2.25, -L * 0.07));
    bp.metal.push(cyl(0.04, 0.04, 1.4, 'y', 0, hullH + 3.3, -L * 0.1, 6));
    boxCollider(bp, W * 0.37, 1.35, L * 0.25, 0, hullH + 1.35, -L * 0.04);
  }
  bp.lights.head.push(box(0.16, 0.1, 0.08, 0, hullH + 0.1, L / 2 - 0.5));
  bp.lights.tail.push(box(0.14, 0.08, 0.06, W * 0.3, hullH - 0.1, -L / 2), box(0.14, 0.08, 0.06, -W * 0.3, hullH - 0.1, -L / 2));
  bp.headlightPos.push([0, hullH + 0.1, L / 2 - 0.4]);
  bp.exhausts.push([0, 0.2, -L / 2]);
  bp.enginePos = [0, hullH * 0.6, -L * 0.36];
  bp.waterline = hullH * 0.42;
  boxCollider(bp, W * 0.47, hullH / 2, L * 0.47, 0, hullH / 2, 0);
  return bp;
}

function buildHeli(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const H = d.height;
  const W = d.width;
  const cy = 1.3;
  const cz = 0.8;
  bp.paint.push(ellipsoid(W * 0.42, 0.95, 2.3, 0, cy, cz, 16, 10));
  bp.paint.push(cyl(0.14, 0.3, 4.4, 'z', 0, cy + 0.35, -3.2, 10), box(0.08, 1.2, 0.8, 0, cy + 0.9, -5.1), box(1.3, 0.06, 0.5, 0, cy + 0.45, -4.9));
  bp.paint.push(box(0.9, 0.45, 1.5, 0, H - 0.75, cz - 0.2));
  bp.glass.push(ellipsoid(W * 0.4, 0.8, 1.25, 0, cy + 0.08, cz + 1.2, 14, 10));
  for (const sx of [W * 0.42, -W * 0.42]) {
    bp.trim.push(box(0.09, 0.09, 3.4, sx, 0.045, cz), box(0.06, 0.5, 0.06, sx * 0.92, 0.3, cz + 0.9), box(0.06, 0.5, 0.06, sx * 0.92, 0.3, cz - 0.9));
  }
  bp.metal.push(cyl(0.08, 0.08, 0.4, 'y', 0, H - 0.35, cz - 0.2, 8));
  if (def.flags.stripe !== undefined) {
    bp.secondColor = def.flags.stripe;
    bp.second.push(cyl(0.31, 0.2, 1.2, 'z', 0, cy + 0.35, -1.9, 10));
  }
  const span = d.length * 0.94;
  bp.parts.push({ name: 'rotor', pos: [0, H - 0.12, cz - 0.2], mat: 'trim', geo: [box(span, 0.035, 0.3), box(0.3, 0.035, span), cyl(0.2, 0.2, 0.1, 'y', 0, 0, 0, 10)] });
  bp.parts.push({ name: 'tailRotor', pos: [0.16, cy + 0.95, -5.2], mat: 'trim', geo: [box(0.03, 1.5, 0.14), box(0.03, 0.14, 1.5)] });
  bp.lights.head.push(box(0.2, 0.12, 0.1, 0, 0.55, cz + 2.15));
  bp.lights.tail.push(box(0.08, 0.08, 0.08, 0, cy + 1.5, -5.3));
  bp.lights.sirenA.push(box(0.1, 0.08, 0.1, W * 0.44, cy, cz));
  bp.lights.sirenB.push(box(0.1, 0.08, 0.1, -W * 0.44, cy, cz));
  bp.headlightPos.push([0, 0.55, cz + 2.2]);
  bp.exhausts.push([0, H - 0.7, cz - 1.2]);
  bp.enginePos = [0, H - 0.75, cz - 0.3];
  for (let i = 0; i < def.doors; i++) bp.doors.push({ x: i % 2 ? W * 0.42 : -W * 0.42, y: 0.6, z: cz + 0.6, side: i % 2 ? 'left' : 'right' });
  boxCollider(bp, W * 0.44, 1.1, 2.3, 0, 1.1, cz);
  boxCollider(bp, 0.25, 0.3, 2.3, 0, cy + 0.4, -3.3);
  return bp;
}

function buildPlane(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const span = d.width;
  const H = d.height;
  const jet = def.flags.body === 'jet';
  const r = jet ? 1.0 : 0.66;
  const cy = d.groundClearance + r;
  // fuselage
  const fus = cyl(r * 0.92, r, L * 0.5, 'z', 0, cy, L * 0.08, 14);
  const nose = ellipsoid(r * 0.92, r * 0.92, L * 0.17, 0, cy, L * 0.33, 14, 8);
  const tail = cyl(r, r * 0.3, L * 0.36, 'z', 0, cy + r * 0.2, -L * 0.34, 14);
  bp.paint.push(fus, nose, tail);
  const wingY = jet ? cy - r * 0.45 : cy + r * 0.85;
  const chord = jet ? 2.6 : 1.5;
  bp.paint.push(box(span, 0.14, chord, 0, wingY, jet ? -0.4 : 0.5));
  const finH = H - (cy + r * 0.5);
  bp.paint.push(box(0.12, finH, 1.3, 0, cy + r * 0.5 + finH / 2, -L / 2 + 0.75), box(span * 0.32, 0.09, 0.95, 0, jet ? H - 0.1 : cy + r * 0.4, -L / 2 + 0.6));
  // windows
  bp.glass.push(ellipsoid(r * 0.8, r * 0.5, L * 0.07, 0, cy + r * 0.45, L * 0.3, 12, 8));
  if (jet) {
    bp.trim.push(box(r * 2.02, 0.22, L * 0.34, 0, cy + r * 0.2, L * 0.02));
    for (const sx of [r + 0.55, -r - 0.55]) bp.metal.push(cyl(0.42, 0.36, 2.4, 'z', sx, cy + r * 0.5, -L * 0.24, 12));
  } else {
    bp.parts.push({ name: 'propeller', pos: [0, cy, L / 2 - 0.02], mat: 'trim', geo: [box(0.16, 1.9, 0.04), box(1.9, 0.16, 0.04), cyl(0.14, 0.05, 0.3, 'z', 0, 0, 0.08, 8)] });
    for (const sx of [span * 0.24, -span * 0.24]) bp.metal.push(box(0.05, wingY - cy, 0.05, sx * 0.55, (wingY + cy) / 2, 0.5));
  }
  if (def.flags.floats) {
    for (const sx of [1.35, -1.35]) {
      bp.second.push(ellipsoid(0.34, 0.36, L * 0.36, sx, 0.36, 0.3, 10, 8));
      bp.metal.push(box(0.06, cy - r * 0.6 - 0.5, 0.06, sx, (cy - r * 0.6 + 0.6) / 2, 1.2), box(0.06, cy - r * 0.6 - 0.5, 0.06, sx, (cy - r * 0.6 + 0.6) / 2, -0.8));
    }
    bp.secondColor = 0xe9e6dc;
    boxCollider(bp, 1.7, 0.36, L * 0.36, 0, 0.36, 0.3);
  } else {
    const wr = d.wheelRadius;
    const gx = jet ? 1.5 : 1.15;
    addWheel(bp, 0, L * 0.3, wr, wr * 0.6, true, true);
    addWheel(bp, gx, -0.5, wr, wr * 0.7, false, false);
    addWheel(bp, -gx, -0.5, wr, wr * 0.7, false, false);
    bp.metal.push(box(0.07, cy - r * 0.7, 0.07, 0, (cy - r * 0.7) / 2 + wr, L * 0.3), box(0.07, wingY - wr, 0.07, gx, (wingY + wr) / 2, -0.5), box(0.07, wingY - wr, 0.07, -gx, (wingY + wr) / 2, -0.5));
    // landing gear footprint so the aircraft rests on something
    boxCollider(bp, gx + 0.15, d.groundClearance / 2, L * 0.2, 0, d.groundClearance / 2, L * 0.08);
  }
  bp.lights.head.push(box(0.14, 0.1, 0.08, span * 0.3, wingY, chord / 2 + (jet ? -0.4 : 0.5)), box(0.14, 0.1, 0.08, -span * 0.3, wingY, chord / 2 + (jet ? -0.4 : 0.5)));
  bp.lights.indL.push(box(0.1, 0.08, 0.2, span / 2, wingY, jet ? -0.4 : 0.5));
  bp.lights.indR.push(box(0.1, 0.08, 0.2, -span / 2, wingY, jet ? -0.4 : 0.5));
  bp.lights.tail.push(box(0.08, 0.08, 0.08, 0, H - 0.05, -L / 2 + 0.3));
  bp.headlightPos.push([span * 0.3, wingY, 1], [-span * 0.3, wingY, 1]);
  bp.exhausts.push(jet ? [r + 0.55, cy + r * 0.5, -L * 0.32] : [0.4, cy - r * 0.6, L * 0.2]);
  bp.enginePos = jet ? [0, cy + r * 0.5, -L * 0.24] : [0, cy, L * 0.38];
  for (let i = 0; i < def.doors; i++) bp.doors.push({ x: i % 2 ? r : -r, y: cy - r * 0.5, z: 0.8, side: i % 2 ? 'left' : 'right' });
  boxCollider(bp, r * 0.9, r * 0.9, L * 0.46, 0, cy, 0);
  boxCollider(bp, span / 2, 0.12, chord / 2, 0, wingY, jet ? -0.4 : 0.5);
  return bp;
}

function buildArmour(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const W = d.width;
  const H = d.height;
  const apc = def.flags.body === 'apc';
  const cl = d.groundClearance;
  const hullTop = apc ? H - 0.55 : H * 0.56;
  if (apc) {
    bp.paint.push(sideProfile([[-L / 2, cl], [-L / 2, hullTop - 0.2], [-L / 2 + 0.4, hullTop], [L / 2 - 1.6, hullTop], [L / 2 - 0.3, cl + 0.75], [L / 2, cl + 0.35], [L / 2 - 0.5, cl]], W * 0.9, 0.08));
    const r = d.wheelRadius;
    const x = W / 2 - r * 0.32;
    const n = 4;
    for (let i = 0; i < n; i++) {
      const z = L * 0.36 - (i * L * 0.72) / (n - 1);
      addWheel(bp, x, z, r, r * 0.62, i < 2, i < 2);
      addWheel(bp, -x, z, r, r * 0.62, i < 2, i < 2);
    }
    bp.glass.push(box(W * 0.6, 0.18, 0.06, 0, hullTop - 0.22, L / 2 - 1.28));
  } else {
    bp.paint.push(sideProfile([[-L / 2 + 0.2, cl], [-L / 2, cl + 0.5], [-L / 2 + 0.2, hullTop], [L / 2 - 1.3, hullTop], [L / 2 - 0.1, cl + 0.55], [L / 2 - 0.4, cl]], W * 0.62, 0.07));
    for (const sx of [W * 0.405, -W * 0.405]) {
      bp.trim.push(sideProfile([[-L / 2 + 0.35, 0], [-L / 2, 0.45], [-L / 2 + 0.25, 1.0], [L / 2 - 0.25, 1.0], [L / 2, 0.45], [L / 2 - 0.35, 0]], W * 0.19, 0.05).translate(sx, 0, 0));
      bp.paint.push(box(W * 0.21, 0.06, L * 0.94, sx, 1.03, 0));
    }
  }
  const ty = hullTop;
  const tz = apc ? 0.2 : -0.3;
  const tr = apc ? 0.7 : 1.25;
  const th = H - hullTop;
  bp.parts.push({ name: 'turret', pos: [0, ty, tz], mat: 'paint', geo: [cyl(tr * 0.82, tr, th, 'y', 0, th / 2, 0, 12), box(tr * 0.9, th * 0.7, tr * 0.9, 0, th * 0.45, -tr * 0.75), cyl(0.3, 0.3, 0.1, 'y', -tr * 0.35, th + 0.04, -0.1, 10)] });
  const blen = apc ? 1.9 : 4.4;
  const brad = apc ? 0.05 : 0.1;
  bp.parts.push({ name: 'barrel', parent: 'turret', pos: [0, th * 0.5, tr * 0.7], mat: 'trim', geo: [cyl(brad, brad, blen, 'z', 0, 0, blen / 2, 8), cyl(brad * 1.5, brad * 1.5, 0.35, 'z', 0, 0, blen - 0.18, 8)] });
  bp.muzzle = [0, ty + th * 0.5, tz + tr * 0.7 + blen];
  bp.lights.head.push(box(0.18, 0.12, 0.08, W * 0.26, hullTop - 0.2, L / 2 - (apc ? 0.9 : 0.75)), box(0.18, 0.12, 0.08, -W * 0.26, hullTop - 0.2, L / 2 - (apc ? 0.9 : 0.75)));
  bp.lights.tail.push(box(0.14, 0.1, 0.06, W * 0.26, hullTop - 0.25, -L / 2 + 0.03), box(0.14, 0.1, 0.06, -W * 0.26, hullTop - 0.25, -L / 2 + 0.03));
  bp.headlightPos.push([W * 0.26, hullTop - 0.2, L / 2 - 0.7], [-W * 0.26, hullTop - 0.2, L / 2 - 0.7]);
  bp.exhausts.push([W * 0.3, hullTop, -L / 2 + 0.3]);
  bp.enginePos = [0, hullTop - 0.3, -L * 0.3];
  // the hull box reaches the ground: tracks / wheels of armour have no suspension (tank.js slides it)
  boxCollider(bp, W / 2, (hullTop - 0.03) / 2, L * 0.48, 0, 0.03 + (hullTop - 0.03) / 2, 0);
  boxCollider(bp, tr * 0.85, th / 2, tr * 0.95, 0, ty + th / 2, tz - tr * 0.2);
  return bp;
}

function buildHover(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const W = d.width;
  const H = d.height;
  const cl = d.groundClearance;
  const belt = cl + (H - cl) * 0.58;
  bp.paint.push(sideProfile([[-L / 2, cl + 0.12], [-L / 2 + 0.1, belt + 0.05], [-0.6, belt], [0.9, belt - 0.02], [L / 2 - 0.3, cl + 0.3], [L / 2, cl + 0.14], [L / 2 - 0.3, cl], [-L / 2 + 0.3, cl]], W * 0.92, 0.12));
  bp.glass.push(sideProfile([[-1.3, belt - 0.02], [-0.7, H - 0.02], [0.1, H - 0.04], [0.95, belt - 0.03]], W * 0.7, 0.08));
  const px = W / 2 - 0.3;
  for (const sx of [px, -px]) for (const z of [L * 0.3, -L * 0.3]) {
    bp.trim.push(cyl(0.34, 0.3, 0.1, 'y', sx, cl - 0.02, z, 14));
    bp.lights.glow.push(cyl(0.26, 0.26, 0.03, 'y', sx, cl - 0.075, z, 14));
  }
  bp.lights.head.push(box(W * 0.6, 0.05, 0.06, 0, cl + 0.3, L / 2 - 0.16));
  bp.lights.tail.push(box(W * 0.75, 0.05, 0.06, 0, belt - 0.05, -L / 2 + 0.02));
  bp.headlightPos.push([W * 0.3, cl + 0.3, L / 2], [-W * 0.3, cl + 0.3, L / 2]);
  bp.exhausts.push([0, cl + 0.2, -L / 2]);
  for (let i = 0; i < def.doors; i++) bp.doors.push({ x: i % 2 ? W / 2 : -W / 2, y: cl + 0.3, z: 0.4, side: i % 2 ? 'left' : 'right' });
  boxCollider(bp, W / 2, (belt - 0.02) / 2, L / 2, 0, (belt + 0.02) / 2, 0);
  boxCollider(bp, W * 0.36, (H - belt) / 2, 1.0, 0, (H + belt) / 2, -0.2);
  return bp;
}

function buildUfo(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const R = d.width / 2;
  const H = d.height;
  const cy = d.groundClearance + 0.55;
  bp.paint.push(ellipsoid(R, 0.55, R, 0, cy, 0, 24, 10));
  bp.metal.push(cyl(R * 0.5, R * 0.72, 0.3, 'y', 0, cy - 0.5, 0, 20));
  bp.glass.push(ellipsoid(R * 0.42, H - cy - 0.2, R * 0.42, 0, cy + 0.25, 0, 16, 10));
  const n = 10;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    bp.lights.glow.push(ellipsoid(0.16, 0.08, 0.16, Math.sin(a) * R * 0.82, cy - 0.3, Math.cos(a) * R * 0.82, 8, 6));
  }
  bp.lights.head.push(cyl(R * 0.3, R * 0.3, 0.05, 'y', 0, cy - 0.67, 0, 16));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    bp.trim.push(cyl(0.05, 0.08, cy - 0.3, 'y', Math.sin(a) * R * 0.5, (cy - 0.3) / 2, Math.cos(a) * R * 0.5, 6));
  }
  bp.headlightPos.push([0, cy - 0.7, 0]);
  bp.enginePos = [0, cy, 0];
  bp.colliders.push({ shape: 'cylinder', half: [R * 0.92, (cy + 0.5) / 2, R * 0.92], offset: [0, (cy + 0.5) / 2, 0] });
  boxCollider(bp, R * 0.4, (H - cy - 0.4) / 2, R * 0.4, 0, cy + 0.4 + (H - cy - 0.4) / 2, 0);
  return bp;
}

const NEW_BUILDERS = {
  speedboat: buildSpeedboat,
  jetski: buildJetski,
  fishing: buildFishing,
  yacht: buildYacht,
  heli: buildHeliKit,
  prop: buildPropPlane,
  jet: buildJet,
  tank: buildTank,
  apc: buildApc,
  hover: buildHoverKit,
  ufo: buildUfoKit,
};

const kitCache = new Map();

/**
 * specialBlueprint(def, lod) → cached Kit blueprint (+ extras) for a special vehicle id / lod.
 * @param {object} def
 * @param {number} lod 0 | 1
 */
export function specialBlueprint(def, lod) {
  const l = lod === 1 ? 1 : 0;
  const key = def.id + '|' + l;
  let bp = kitCache.get(key);
  if (bp) return bp;
  const build = NEW_BUILDERS[def.flags.body];
  if (!build) return null;
  const k = new Kit(def, l);
  if (def.livery) k.livery = { c2: def.livery.c2 !== undefined ? def.livery.c2 : 0x141416, c3: def.livery.c3 !== undefined ? def.livery.c3 : 0xffffff };
  const sx = build(k, def) || newSx();
  bp = finishSpecial(k, sx);
  kitCache.set(key, bp);
  return bp;
}

/**
 * buildSpecialVehicle(def, opts) → model for classes boat | heli | plane | tank | special.
 * @param {object} def vehicle definition
 * @param {{color?: number, seed?: number, lod?: number}} [opts]
 */
export function buildSpecialVehicle(def, opts) {
  const o = opts || {};
  const kbp = specialBlueprint(def, o.lod);
  if (kbp) return instantiateSpecial(kbp, o);
  let bp = cache.get(def.id);
  if (!bp) {
    const body = def.flags.body;
    if (def.class === 'heli') bp = buildHeli(def);
    else if (def.class === 'plane') bp = buildPlane(def);
    else if (def.class === 'tank') bp = buildArmour(def);
    else if (body === 'ufo') bp = buildUfo(def);
    else bp = buildHover(def);
    cache.set(def.id, bp);
  }
  const model = instantiate(bp, opts);
  if (bp.waterline !== undefined) model.waterline = bp.waterline;
  if (bp.muzzle) model.muzzle = bp.muzzle.slice();
  return model;
}

export default buildSpecialVehicle;
