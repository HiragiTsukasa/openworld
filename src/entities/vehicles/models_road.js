// MUGEN CITY — placeholder models for road vehicles: cars, trucks, buses, bikes.
//
// FOUNDATION PLACEHOLDER — to be replaced by the `vmodel` module. Parametric silhouettes built
// from each definition's dimensions and `flags.body` style: extruded side profile (paint), a
// glass greenhouse, wheels, lights that react to setLights(). Blueprints are cached per id.

import { newBlueprint, instantiate, sideProfile, box, cyl, addWheel, boxCollider } from './modelkit.js';

/**
 * Style table. Fractions of the vehicle length unless noted:
 *   hood  — distance from the nose to the windscreen base
 *   deck  — distance from the tail to the rear window base (0 = glass reaches the tail)
 *   belt  — beltline height as a fraction of the body height (clearance → roof)
 *   rakeF / rakeR — how far the roof is inset from the glass base (front / rear)
 */
const STYLES = {
  sedan: { hood: 0.25, deck: 0.17, belt: 0.52, rakeF: 0.13, rakeR: 0.1 },
  hatch: { hood: 0.22, deck: 0.02, belt: 0.5, rakeF: 0.12, rakeR: 0.07 },
  wagon: { hood: 0.24, deck: 0.02, belt: 0.52, rakeF: 0.12, rakeR: 0.05 },
  suv: { hood: 0.23, deck: 0.02, belt: 0.53, rakeF: 0.09, rakeR: 0.05 },
  van: { hood: 0.07, deck: 0.01, belt: 0.46, rakeF: 0.08, rakeR: 0.02 },
  coupe: { hood: 0.31, deck: 0.15, belt: 0.57, rakeF: 0.16, rakeR: 0.17 },
  wedge: { hood: 0.27, deck: 0.12, belt: 0.6, rakeF: 0.2, rakeR: 0.16, nose: 0.55 },
  pickup: { hood: 0.2, deck: 0.44, belt: 0.5, rakeF: 0.07, rakeR: 0.02, bed: true },
  box: { hood: 0.05, deck: 0.7, belt: 0.34, rakeF: 0.05, rakeR: 0.01, cargo: true },
  semi: { hood: 0.04, deck: 0.62, belt: 0.36, rakeF: 0.04, rakeR: 0.01, flatbed: true },
  bus: { hood: 0.01, deck: 0.01, belt: 0.36, rakeF: 0.02, rakeR: 0.01, bus: true },
};

const cache = new Map();

function lightBoxes(bp, d, bodyW, belt, cl) {
  const L = d.length;
  const hx = bodyW / 2 - 0.2;
  const hy = cl + (belt - cl) * 0.66;
  const zf = L / 2 - 0.03;
  const zr = -L / 2 + 0.03;
  bp.lights.head.push(box(0.3, 0.13, 0.08, hx, hy, zf), box(0.3, 0.13, 0.08, -hx, hy, zf));
  bp.lights.tail.push(box(0.3, 0.12, 0.08, hx, belt - 0.2, zr), box(0.3, 0.12, 0.08, -hx, belt - 0.2, zr));
  bp.lights.reverse.push(box(0.12, 0.08, 0.08, 0, belt - 0.2, zr));
  const ix = bodyW / 2 - 0.02;
  bp.lights.indL.push(box(0.08, 0.1, 0.12, ix, hy, zf - 0.08), box(0.08, 0.1, 0.12, ix, belt - 0.2, zr + 0.08));
  bp.lights.indR.push(box(0.08, 0.1, 0.12, -ix, hy, zf - 0.08), box(0.08, 0.1, 0.12, -ix, belt - 0.2, zr + 0.08));
  bp.headlightPos.push([hx, hy, zf], [-hx, hy, zf]);
  bp.exhausts.push([-bodyW / 2 + 0.3, cl + 0.06, -L / 2]);
}

function sirenBar(bp, y, z, w) {
  bp.trim.push(box(w, 0.05, 0.3, 0, y + 0.025, z));
  bp.lights.sirenA.push(box(w * 0.42, 0.11, 0.24, -w * 0.25, y + 0.1, z));
  bp.lights.sirenB.push(box(w * 0.42, 0.11, 0.24, w * 0.25, y + 0.1, z));
}

function wheelSet(bp, def, shiftZ) {
  const d = def.dims;
  const r = d.wheelRadius;
  const ww = Math.max(0.1, Math.min(0.5, r * 0.68));
  const x = d.track / 2;
  const zf = d.wheelbase / 2 + shiftZ;
  const zr = -d.wheelbase / 2 + shiftZ;
  const rearSteer = !!def.flags.rearSteer;
  addWheel(bp, x, zf, r, ww, true, !rearSteer);
  addWheel(bp, -x, zf, r, ww, true, !rearSteer);
  addWheel(bp, x, zr, r, ww, false, rearSteer);
  addWheel(bp, -x, zr, r, ww, false, rearSteer);
  if (def.flags.wheels >= 6) {
    addWheel(bp, x, zr + r * 2.25, r, ww, false, false);
    addWheel(bp, -x, zr + r * 2.25, r, ww, false, false);
  }
  return ww;
}

/** Closed car body: sedan, hatch, wagon, suv, van, coupe, wedge, pickup, box, semi, bus. */
function buildBody(def, style) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const H = d.height;
  const cl = d.groundClearance;
  const ww = wheelSet(bp, def, style.cargo || style.flatbed ? L * 0.03 : 0);
  const bodyW = Math.min(d.width, d.track + ww - 0.1);
  const belt = cl + (H - cl) * style.belt;
  const zF = L / 2 - style.hood * L; // windscreen base
  const zR = -L / 2 + style.deck * L; // rear glass base
  const hoodY = belt - (H - cl) * 0.07;
  const noseY = cl + (belt - cl) * (style.nose || 0.72);
  const deckY = style.bed ? belt - (H - cl) * 0.1 : belt - 0.03;

  // lower body (paint)
  const lower = [
    [-L / 2 + 0.05, cl],
    [-L / 2, cl + (belt - cl) * 0.35],
    [-L / 2 + 0.03, deckY],
  ];
  if (style.deck > 0.05) lower.push([zR - 0.02, deckY], [zR, belt]);
  else lower.push([zR, belt]);
  lower.push([zF, belt], [L / 2 - 0.22, hoodY], [L / 2, noseY], [L / 2 - 0.05, cl]);
  if (style.cargo || style.flatbed) {
    // cab only is painted; the chassis under the cargo is trim
    const cabR = zR;
    bp.paint.push(sideProfile([[cabR, cl + 0.1], [cabR, belt], [zF, belt], [L / 2 - 0.1, hoodY], [L / 2, noseY], [L / 2 - 0.05, cl + 0.1]], bodyW, 0.06));
    bp.trim.push(box(bodyW * 0.7, 0.3, cabR + L / 2, 0, cl + 0.25, (cabR - L / 2) / 2));
  } else {
    bp.paint.push(sideProfile(lower, bodyW, 0.07));
  }

  // greenhouse (glass) + roof (paint)
  const gw = bodyW * (style.bus ? 0.985 : 0.9);
  const topF = zF - style.rakeF * L;
  const topR = zR + style.rakeR * L;
  const roofY = H - 0.06;
  bp.glass.push(sideProfile([[zR, belt - 0.01], [topR, roofY], [topF, roofY], [zF, belt - 0.01]], gw, 0.04));
  bp.paint.push(box(gw * 0.96, 0.07, Math.max(0.2, topF - topR), 0, H - 0.035, (topF + topR) / 2));
  // pillars so the roof does not float
  const px = gw / 2 - 0.035;
  for (const sx of [px, -px]) {
    bp.paint.push(box(0.06, roofY - belt, 0.08, sx, (roofY + belt) / 2, (topF + zF) / 2));
    bp.paint.push(box(0.06, roofY - belt, 0.08, sx, (roofY + belt) / 2, (topR + zR) / 2));
    if (topF - topR > 1.6) bp.paint.push(box(0.06, roofY - belt, 0.07, sx, (roofY + belt) / 2, (topF + topR) / 2));
  }
  if (style.bus) {
    for (let z = zR + 1.2; z < zF - 0.6; z += 1.3) for (const sx of [px, -px]) bp.paint.push(box(0.05, roofY - belt, 0.09, sx, (roofY + belt) / 2, z));
  }

  // bumpers / sills
  bp.trim.push(box(bodyW + 0.02, 0.16, 0.14, 0, cl + 0.14, L / 2 - 0.05), box(bodyW + 0.02, 0.16, 0.14, 0, cl + 0.14, -L / 2 + 0.05));
  bp.trim.push(box(bodyW * 0.6, 0.12, 0.05, 0, cl + (noseY - cl) * 0.62, L / 2 - 0.01));

  if (style.cargo) {
    const z0 = -L / 2 + 0.04;
    const z1 = zR - 0.08;
    const cw = Math.min(d.width, bodyW + 0.12);
    const list = def.flags.emergency || def.id === 'garbage_truck' ? bp.paint : bp.second;
    list.push(box(cw, H - (cl + 0.36), z1 - z0, 0, (H + cl + 0.36) / 2, (z0 + z1) / 2));
    if (def.flags.stripe !== undefined) {
      bp.secondColor = def.flags.stripe;
      bp.second.push(box(cw + 0.02, 0.22, z1 - z0 - 0.2, 0, belt + 0.25, (z0 + z1) / 2));
    }
  } else if (style.flatbed) {
    bp.metal.push(box(bodyW * 0.8, 0.12, zR + L / 2 - 0.3, 0, cl + 0.46, (zR - L / 2) / 2), cyl(0.5, 0.5, 0.1, 'y', 0, cl + 0.56, -L * 0.22, 14));
  } else if (style.bed) {
    // open cargo bed: side walls + tailgate are the lower body; add a dark bed floor recess
    bp.trim.push(box(bodyW * 0.86, 0.04, zR + L / 2 - 0.25, 0, deckY + 0.005, (zR - L / 2) / 2 - 0.05));
    if (def.flags.hook) bp.metal.push(box(0.12, 0.9, 0.12, 0, deckY + 0.45, -L / 2 + 0.6), box(0.1, 0.1, 1.1, 0, deckY + 0.9, -L / 2 + 0.2));
  }

  if (def.flags.twoTone !== undefined) {
    bp.secondColor = def.flags.twoTone;
    const zc = (zF + zR) / 2;
    const len = Math.max(0.6, zF - zR - 0.1);
    for (const sx of [bodyW / 2, -bodyW / 2]) bp.second.push(box(0.03, (belt - cl) * 0.72, len, sx, cl + (belt - cl) * 0.5, zc));
    bp.second.push(box(bodyW * 0.9, 0.02, L / 2 - zF - 0.3, 0, hoodY + 0.035, (L / 2 + zF) / 2 - 0.1));
  }
  if (def.flags.siren) sirenBar(bp, H, (topF + topR) / 2 + 0.15, Math.min(1.3, gw * 0.75));
  if (def.flags.roofSign !== undefined) bp.lights.sign.push(box(0.34, 0.14, 0.16, 0, H + 0.07, (topF + topR) / 2));

  lightBoxes(bp, d, bodyW, belt, cl);

  // doors: one hinge per seat row side (placeholder pivots, no door mesh)
  const sideX = bodyW / 2;
  for (let i = 0; i < def.doors; i++) {
    const seat = def.seats[Math.min(i, def.seats.length - 1)];
    const left = i % 2 === 1;
    bp.doors.push({ x: left ? sideX : -sideX, y: cl + 0.3, z: seat.z + 0.5, side: left ? 'left' : 'right' });
  }

  bp.enginePos = [0, (belt + cl) / 2, L / 2 - Math.max(0.5, style.hood * L * 0.5)];
  // colliders: lower body + cabin
  boxCollider(bp, d.width / 2, (belt - cl) / 2, L / 2, 0, (belt + cl) / 2, 0);
  if (style.cargo) boxCollider(bp, d.width / 2, (H - belt) / 2, (L - 0.2) / 2, 0, (H + belt) / 2, 0);
  else boxCollider(bp, d.width * 0.44, (H - belt) / 2, Math.max(0.3, (topF - topR) / 2 + 0.2), 0, (H + belt) / 2, (topF + topR) / 2);
  return bp;
}

/** Open frame vehicles: buggy, kart, tractor, forklift. */
function buildOpen(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const H = d.height;
  const cl = d.groundClearance;
  const body = def.flags.body;
  const r = d.wheelRadius;
  const x = d.track / 2;
  const zf = d.wheelbase / 2;
  const zr = -d.wheelbase / 2;
  if (body === 'tractor') {
    const fr = r * 0.58;
    addWheel(bp, x * 0.82, zf, fr, fr * 0.6, true, true);
    addWheel(bp, -x * 0.82, zf, fr, fr * 0.6, true, true);
    addWheel(bp, x, zr, r, r * 0.6, false, false);
    addWheel(bp, -x, zr, r, r * 0.6, false, false);
  } else {
    const ww = r * (body === 'kart' ? 0.9 : 0.7);
    const rs = !!def.flags.rearSteer;
    addWheel(bp, x, zf, r, ww, true, !rs);
    addWheel(bp, -x, zf, r, ww, true, !rs);
    addWheel(bp, x, zr, r, ww, false, rs);
    addWheel(bp, -x, zr, r, ww, false, rs);
  }
  const w = Math.max(0.4, d.track - r * 0.6);
  const floor = def.seats[0].y;
  if (body === 'kart') {
    bp.paint.push(sideProfile([[-L / 2 + 0.1, cl], [-L / 2 + 0.1, cl + 0.16], [L / 2 - 0.25, cl + 0.16], [L / 2, cl + 0.08], [L / 2, cl]], w, 0.03));
    bp.paint.push(box(0.5, 0.4, 0.08, 0, cl + 0.35, -0.55));
    bp.trim.push(cyl(0.02, 0.02, 0.45, 'y', 0, cl + 0.35, 0.3, 6), cyl(0.15, 0.15, 0.03, 'z', 0, cl + 0.58, 0.28, 12), box(0.4, 0.25, 0.35, 0, cl + 0.3, -0.8));
  } else if (body === 'buggy') {
    bp.paint.push(sideProfile([[-L / 2, cl], [-L / 2, cl + 0.5], [-0.2, cl + 0.42], [L / 2 - 0.5, cl + 0.4], [L / 2, cl + 0.22], [L / 2, cl]], w, 0.06));
    const cage = [];
    for (const sx of [w / 2 - 0.04, -w / 2 + 0.04]) {
      cage.push(box(0.06, H - cl - 0.4, 0.06, sx, (H + cl + 0.4) / 2, -0.75), box(0.06, H - cl - 0.4, 0.06, sx, (H + cl + 0.4) / 2, 0.55), box(0.06, 0.06, 1.36, sx, H - 0.03, -0.1));
    }
    cage.push(box(w, 0.06, 0.06, 0, H - 0.03, -0.75), box(w, 0.06, 0.06, 0, H - 0.03, 0.55));
    bp.trim.push(...cage, box(w * 0.8, 0.5, 0.5, 0, cl + 0.7, -L / 2 + 0.35));
  } else if (body === 'tractor') {
    bp.paint.push(sideProfile([[-0.2, cl + 0.3], [-0.2, cl + 1.05], [L / 2 - 0.15, cl + 0.95], [L / 2, cl + 0.8], [L / 2, cl + 0.3]], 0.75, 0.06));
    bp.paint.push(box(1.1, 0.25, 1.3, 0, floor - 0.1, -0.75), box(0.34, 0.5, 0.12, x - 0.05, floor + 0.3, zr), box(0.34, 0.5, 0.12, -x + 0.05, floor + 0.3, zr));
    bp.trim.push(box(0.5, 0.5, 0.12, 0, floor + 0.5, -1.05), cyl(0.03, 0.03, 0.7, 'y', 0, floor + 0.6, -0.15, 6), cyl(0.2, 0.2, 0.03, 'z', 0, floor + 0.95, -0.2, 12));
    for (const sx of [0.5, -0.5]) for (const z of [-1.3, -0.25]) bp.trim.push(box(0.05, H - floor - 0.1, 0.05, sx, (H + floor) / 2, z));
    bp.paint.push(box(1.2, 0.06, 1.3, 0, H - 0.03, -0.78));
    bp.metal.push(cyl(0.05, 0.05, 0.8, 'y', 0.3, cl + 1.4, L / 2 - 0.6, 8));
  } else {
    // forklift
    bp.paint.push(box(w + 0.1, 0.75, L * 0.62, 0, cl + 0.45, -L * 0.12));
    bp.trim.push(box(w * 0.9, 0.5, 0.5, 0, cl + 0.95, -L / 2 + 0.45));
    for (const sx of [w / 2 - 0.05, -w / 2 + 0.05]) {
      bp.trim.push(box(0.06, H - cl - 0.8, 0.06, sx, (H + cl + 0.8) / 2, -0.7), box(0.06, H - cl - 0.8, 0.06, sx, (H + cl + 0.8) / 2, 0.35));
      bp.metal.push(box(0.09, H + 0.4, 0.09, sx * 0.8, (H + 0.4) / 2 + 0.05, L / 2 - 0.42), box(0.1, 0.05, 1.05, sx * 0.7, 0.08, L / 2 + 0.05));
    }
    bp.trim.push(box(w, 0.05, 1.1, 0, H - 0.03, -0.18));
    bp.parts.push({ name: 'hook', pos: [0, 0.1, L / 2 - 0.3], mat: 'metal', geo: [box(w * 0.8, 0.5, 0.06, 0, 0.3, 0)] });
  }
  const hy = cl + 0.4;
  bp.lights.head.push(box(0.14, 0.1, 0.06, w / 2 - 0.12, hy, L / 2 - 0.02), box(0.14, 0.1, 0.06, -w / 2 + 0.12, hy, L / 2 - 0.02));
  bp.lights.tail.push(box(0.12, 0.08, 0.06, w / 2 - 0.12, hy, -L / 2 + 0.02), box(0.12, 0.08, 0.06, -w / 2 + 0.12, hy, -L / 2 + 0.02));
  bp.headlightPos.push([w / 2 - 0.12, hy, L / 2], [-w / 2 + 0.12, hy, L / 2]);
  bp.exhausts.push([0.3, cl + 0.1, -L / 2]);
  const top = body === 'kart' ? cl + 0.45 : body === 'buggy' ? cl + 0.7 : cl + 1.0;
  boxCollider(bp, d.width / 2, (top - cl) / 2, L / 2, 0, (top + cl) / 2, 0);
  if (body !== 'kart') boxCollider(bp, d.width * 0.4, (H - top) / 2, L * 0.28, 0, (H + top) / 2, -L * 0.1);
  return bp;
}

/** Motorcycles, scooters, bicycles. */
function buildBike(def) {
  const bp = newBlueprint(def);
  const d = def.dims;
  const L = d.length;
  const H = d.height;
  const r = d.wheelRadius;
  const body = def.flags.body;
  const zf = d.wheelbase / 2;
  const zr = -d.wheelbase / 2;
  const tw = body === 'bicycle' ? 0.045 : body === 'scooter' ? 0.11 : 0.15;
  addWheel(bp, 0, zf, r, tw, true, true);
  addWheel(bp, 0, zr, r, tw, false, false);
  const seatY = def.seats[0].y + 0.3; // hips of the rider
  const barY = H - 0.06;
  const headZ = zf - (barY - r) * 0.42; // steering head (raked fork)
  if (body === 'bicycle') {
    const tube = (x0, y0, z0, x1, y1, z1, list) => {
      const len = Math.hypot(y1 - y0, z1 - z0);
      const g = cyl(0.018, 0.018, len, 'z', 0, 0, 0, 6);
      g.rotateX(-Math.atan2(y1 - y0, z1 - z0));
      g.translate(0, (y0 + y1) / 2, (z0 + z1) / 2);
      list.push(g);
    };
    tube(0, r, zr, 0, seatY - 0.05, zr + 0.3, bp.paint);
    tube(0, seatY - 0.05, zr + 0.3, 0, r + 0.02, 0.05, bp.paint);
    tube(0, r + 0.02, 0.05, 0, barY - 0.2, headZ, bp.paint);
    tube(0, seatY - 0.08, zr + 0.3, 0, barY - 0.15, headZ, bp.paint);
    tube(0, r, zr, 0, r + 0.02, 0.05, bp.paint);
    tube(0, r, zf, 0, barY, headZ - 0.03, bp.metal);
    bp.trim.push(box(0.14, 0.05, 0.26, 0, seatY, zr + 0.28), box(0.5, 0.03, 0.03, 0, barY, headZ - 0.03));
  } else {
    const low = r + (body === 'scooter' ? 0.02 : 0.12);
    const shape =
      body === 'scooter'
        ? [[zr - 0.25, low + 0.1], [zr - 0.3, seatY - 0.02], [zr + 0.45, seatY], [zr + 0.5, low + 0.05], [headZ - 0.12, low], [headZ - 0.02, barY - 0.2], [headZ + 0.12, barY - 0.25], [headZ + 0.1, low - 0.1], [zr + 0.2, low - 0.12]]
        : [[zr - 0.1, seatY - 0.12], [zr - 0.2, seatY + 0.08], [zr + 0.5, seatY], [zr + 0.62, seatY + 0.16], [headZ - 0.05, seatY + 0.2], [headZ + 0.1, seatY + 0.02], [headZ - 0.1, low + 0.05], [zr + 0.35, low]];
    bp.paint.push(sideProfile(shape, body === 'scooter' ? 0.36 : 0.3, 0.05));
    bp.trim.push(box(0.3, 0.3, 0.42, 0, r + 0.12, zr + 0.62), box(0.26, 0.07, 0.6, 0, seatY + 0.04, zr + 0.25), box(0.62, 0.04, 0.04, 0, barY, headZ - 0.03));
    const fork = cyl(0.03, 0.03, Math.hypot(barY - r, zf - headZ), 'z', 0, 0, 0, 6);
    fork.rotateX(-Math.atan2(barY - r, headZ - zf));
    fork.translate(0, (barY + r) / 2, (zf + headZ) / 2);
    bp.metal.push(fork, cyl(0.045, 0.045, 0.5, 'z', -0.14, r + 0.02, zr + 0.1, 8));
    bp.exhausts.push([-0.14, r + 0.02, zr - 0.15]);
  }
  bp.lights.head.push(box(0.14, 0.12, 0.08, 0, barY - 0.16, headZ + 0.1));
  bp.lights.tail.push(box(0.1, 0.06, 0.05, 0, seatY, zr - 0.22));
  bp.headlightPos.push([0, barY - 0.16, headZ + 0.14]);
  bp.enginePos = [0, r + 0.15, zr + 0.6];
  boxCollider(bp, 0.22, (H - d.groundClearance) * 0.36, L * 0.44, 0, d.groundClearance + (H - d.groundClearance) * 0.36, 0);
  return bp;
}

/**
 * buildRoadVehicle(def, opts) → model for classes car | truck | bus | bike | bicycle.
 * @param {object} def vehicle definition
 * @param {{color?: number, seed?: number, lod?: number}} [opts]
 */
export function buildRoadVehicle(def, opts) {
  let bp = cache.get(def.id);
  if (!bp) {
    const body = def.flags.body;
    if (def.class === 'bike' || def.class === 'bicycle') bp = buildBike(def);
    else if (body === 'kart' || body === 'buggy' || body === 'tractor' || body === 'forklift') bp = buildOpen(def);
    else bp = buildBody(def, STYLES[body] || STYLES.sedan);
    cache.set(def.id, bp);
  }
  return instantiate(bp, opts);
}

export default buildRoadVehicle;
