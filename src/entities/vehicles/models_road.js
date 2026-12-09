// MUGEN CITY — road vehicle models (vmodel): cars, trucks, buses, two-wheelers.
//
// roadBlueprint(def, lod) assembles a model with the Kit of modelkit.js and caches it per
// (id, lod): a lofted body shell (side / plan / section profiles with wheel arches, flares,
// shoulder and belt creases, tumblehome, panel lines), skinned doors / bonnet / boot / bumpers,
// glass over a visible right-hand-drive interior, lamps that light up through setLights (plus
// cheap fake light cones), detailed wheels. buildRoadVehicle(def, opts) instantiates it — see
// instantiateKit (modelkit.js) for the model API (ARCHITECTURE §10.1).
//
// Model space: +Z forward, +X = the vehicle's LEFT, origin at ground centre. Bones named …L are
// on the left (+x) side; mirrored geometry swaps them to …R.

import { Kit, LID, TONE, curve, clamp01, instantiateKit } from './modelkit.js';

const PI = Math.PI;
const HALF = PI / 2;
const lerp = (a, b, t) => a + (b - a) * t;

/** lamp colours (sRGB) */
const COL = {
  head: 0xfff1dc, drl: 0xeaf3ff, tail: 0xff1c0e, ind: 0xff9a14, rev: 0xf2f6ff, red: 0xff2a1a, blue: 0x2a56ff,
  amber: 0xffa21a, sign: 0xfff1c4, int: 0xffe2b0, dash: 0x9fe8ff, work: 0xfff8ee,
};
/** peak strength of the headlight beam footprint on the road (additive; tuned on night asphalt at q=low / high) */
const HEAD_POOL = 0.42;

// =================================================================================================
// Small part helpers
// =================================================================================================

/** lens quad (light slot) on a front (+z) or rear (−z) face with a dark bezel; mirrored unless x = 0 */
function lamp(k, rect, x, y, z, w, h, lid, col, o) {
  const opt = o || {};
  const back = opt.back !== undefined ? opt.back : z < 0;
  const s = back ? -1 : 1;
  const mirror = Math.abs(x) > 0.01 && !opt.single;
  k.quad('light', w, h, { at: [x, y, z + s * 0.007], rot: [opt.tilt || 0, back ? PI : 0, 0], rect, lid, col, mirror, bone: opt.bone, minor: opt.minor });
  if (!opt.noBezel) k.box('detail', w + 0.035, h + 0.035, 0.05, { at: [x, y, z - s * 0.022], rot: [opt.tilt || 0, 0, 0], sw: opt.bezel || 'satin', mirror, bone: opt.bone, minor: true });
}

/** side-facing lens (+x face, mirrored) */
function sideLamp(k, x, y, z, w, h, lid, col, o) {
  k.quad('light', w, h, { at: [x, y, z], rot: [0, HALF, 0], lid, col, mirror: true, bone: o && o.bone, minor: true });
}

/** headlight glow: halo + light cone */
function headGlow(k, x, y, z, len) {
  const L = len || 10;
  k.halo([x, y, z + 0.05], 0.5, COL.head, 0.75, LID.HEAD, 0, { mirror: Math.abs(x) > 0.01 });
  k.glowCone([x, y - 0.02, z + 0.06], L, 0.08, L * 0.15, COL.head, 0.03, LID.HEAD, 0.07);
  if (Math.abs(x) > 0.01) k.glowCone([-x, y - 0.02, z + 0.06], L, 0.08, L * 0.15, COL.head, 0.03, LID.HEAD, 0.07);
}

function tailGlow(k, x, y, z) {
  k.halo([x, y, z - 0.05], 0.42, COL.tail, 0.6, LID.TAIL, PI, { mirror: Math.abs(x) > 0.01 });
}

/** rounded box at LOD0, plain box at LOD1 (skipped at LOD1 when o.minor) */
function lbox(k, slot, w, h, d, r, o) {
  k.rbox(slot, w, h, d, r, Object.assign({}, o, { only0: true }));
  if (!o || !o.minor) k.box(slot, w, h, d, Object.assign({}, o, { only1: true }));
}

function plateStyle(def) {
  const f = def.flags || {};
  if (f.kei) return 1;
  if (f.commercial) return 2;
  return 0;
}

/** licence plate (light slot: the plate lamp lights it at night; per-instance number via uPlate) */
function plate(k, x, y, z, back, bone, o) {
  if (k.plate < 0) return;
  const w = (o && o.w) || 0.33;
  k.quad('light', w, w * 0.5, { at: [x, y, z + (back ? -0.009 : 0.009)], rot: [(o && o.tilt) || 0, back ? PI : 0, 0], rect: 'plate' + k.plate + '_0', lid: LID.PLATE, col: 0xffffff, bone, minor: true });
}

function exhaust(k, x, y, z, r, o) {
  const len = (o && o.len) || 0.16;
  k.cyl('detail', r, r, len, { at: [x, y, z + len * 0.3], axis: 'z', sw: 'exhaust', seg: 10, minor: true });
  k.disc('detail', r * 0.8, { at: [x, y, z - len * 0.2 - 0.001], rot: [0, PI, 0], sw: 'gloss', seg: 10, minor: true });
  k.exhausts.push([x, y, z - len * 0.2]);
}

/** decal quads on both sides (+x reads front→back on the left, mirrored text stays readable) */
function sideDecal(k, rect, x, y, z, w, h, o) {
  const opt = o || {};
  k.quad('detail', w, h, { at: [x, y, z], rot: [0, HALF, 0], rect, bone: opt.boneL, minor: true });
  k.quad('detail', w, h, { at: [-x, y, z], rot: [0, -HALF, 0], rect, bone: opt.boneR, minor: true });
}

function addWheels(k, def, o) {
  const ax = def.axles;
  for (let i = 0; i < ax.length; i++) {
    const a = ax[i];
    const sides = a.track > 0 ? [1, -1] : [0];
    for (let s = 0; s < sides.length; s++) {
      k.wheel({
        x: (sides[s] * a.track) / 2,
        z: a.z,
        r: a.r,
        w: a.w,
        rim: (i === 0 ? o.rimF : o.rimB) || o.rim || 'sport5',
        rimR: (i === 0 ? o.rimRatioF : o.rimRatioB) || o.rimRatio,
        front: i === 0,
        steer: a.steer !== 0,
        tread: (i === 0 ? o.treadF : o.treadB) || o.tread || 'road',
        dual: a.dual,
        caliper: o.caliper,
        disc: o.disc,
        bike: o.bike,
      });
    }
  }
}

/** steering wheel on bone 'steer', linked to the first steered wheel */
function steeringWheel(k, x, y, z, r, tilt, o) {
  k.bone('steer', 'body', [x, y, z], [tilt, 0, 0]);
  k.torus('detail', r, r * 0.11, { at: [x, y, z], rot: [tilt, 0, 0], sw: 'black', bone: 'steer', minor: true, rs: 4, ts: 12 });
  k.box('detail', r * 1.7, r * 0.16, r * 0.1, { at: [x, y, z], rot: [tilt, 0, 0], sw: 'black', bone: 'steer', minor: true });
  k.cyl('detail', r * 0.32, r * 0.28, r * 0.25, { at: [x, y, z + 0.02], rot: [tilt + HALF, 0, 0], sw: 'satin', bone: 'steer', minor: true, seg: 8 });
  const col = (o && o.column) || 0.3;
  k.cyl('detail', 0.03, 0.03, col, { at: [x, y - Math.sin(tilt) * col * 0.5, z + Math.cos(tilt) * col * 0.5], rot: [tilt + HALF, 0, 0], sw: 'black', minor: true, seg: 6 });
  let wi = 0;
  for (let i = 0; i < k.wheels.length; i++) if (k.wheels[i].steer && k.wheels[i].front) wi = i;
  k.link('steer', o && o.wheel !== undefined ? o.wheel : wi, 'z', (o && o.ratio) || -7);
}

/** seats from def.seats (cushion top = seat.h) */
function seatsGeo(k, def, sw, o) {
  const seats = def.seats || [];
  const floor = (o && o.floor) || 0;
  const cheap = seats.length > 9;
  let zFront = -1e9;
  for (let i = 0; i < seats.length; i++) zFront = Math.max(zFront, seats[i].z);
  for (let i = 0; i < seats.length; i++) {
    const s = seats[i];
    if (o && o.skip && o.skip(s, i)) continue;
    const bench = s.x === 0 && seats.some((q) => q !== s && Math.abs(q.z - s.z) < 0.25);
    const w = (o && o.w) || (bench ? 0.36 : 0.5);
    const h = s.h;
    // soft-edged front row (seen through the windscreen), plain boxes behind it
    const soft = !cheap && s.z > zFront - 0.3;
    const part = (pw, ph, pd, po) => (soft ? k.rbox('detail', pw, ph, pd, 0.04, po) : k.box('detail', pw, ph, pd, po));
    k.box('detail', w, 0.13, 0.5, { at: [s.x, h - 0.07, s.z + 0.03], sw, minor: true });
    part(w, 0.62, 0.13, { at: [s.x, h + 0.25, s.z - 0.23], rot: [-0.2, 0, 0], sw, minor: true });
    if (!bench) k.box('detail', w * 0.52, 0.15, 0.1, { at: [s.x, h + 0.66, s.z - 0.31], rot: [-0.2, 0, 0], sw, minor: true, only0: true });
    if (h - 0.14 - floor > 0.05) k.box('detail', w * 0.7, h - 0.14 - floor, 0.36, { at: [s.x, (h - 0.14 + floor) / 2, s.z + 0.02], sw: 'carpet', minor: true });
  }
}

// =================================================================================================
// Lofted body shell
// =================================================================================================

/**
 * carBody(k, def, st) — lofted shell + doors / bonnet / boot / bumper bones and joints.
 * Section columns (half section): 0 floor centre, 1–2 wheel-well wall, 3 sill / arch edge,
 * 4 lower side, 5 mid side, 6 shoulder crease, 7 belt crease, 8 window seal, 9 glass, 10 window
 * top, 11 roof edge crease, 12–14 roof crown (14 = centre). Returns the geometry context B.
 */
function carBody(k, def, st) {
  const d = def.dims;
  const H = st.H || d.height;
  const hw = (st.W || d.width) / 2;
  const zF = st.zF !== undefined ? st.zF : d.length / 2;
  const zR = st.zR !== undefined ? st.zR : -d.length / 2;
  const zW0 = zF - st.hood;
  const zW1 = zW0 - st.screen;
  const zR1 = zR + st.deckLen;
  const hasRG = st.rglass > 0.03;
  const zR0 = hasRG ? Math.min(zW1 - 0.25, zR1 + st.rglass) : zR;
  const yS = st.sill !== undefined ? st.sill : d.groundClearance + 0.07;
  const nose = st.nose * H;
  const cowl = st.cowl * H;
  const deck = st.deck * H;
  const tail = st.tail * H;
  const roof = H - st.crown;
  const roofR = roof - (st.roofDrop || 0);

  // ---- profiles ----
  const bp = [[zR, tail]];
  if (st.deckLen > 0.08) bp.push([zR1, deck, Math.min(0.12, st.deckLen * 0.3)]);
  bp.push([zW0, cowl, Math.min(0.1, st.hood * 0.3)]);
  if (st.hood > 0.2) {
    const nr = Math.min(0.12, st.hood * 0.2);
    bp.push([zF - nr, lerp(nose, cowl, nr / st.hood), 0.06]);
    bp.push([zF, nose - st.noseDrop]);
  } else bp.push([zF, nose]);
  const belt = curve(bp);
  const rp = [];
  if (hasRG) {
    rp.push([zR1 - 0.4, deck - 0.4]);
    rp.push([zR1, deck + 0.012, st.rRoundB]);
    rp.push([zR0, roofR, st.rRound]);
  } else rp.push([zR, roofR]);
  rp.push([zW1, roof, st.fRound]);
  rp.push([zW0, cowl + 0.012, st.fRoundB]);
  rp.push([zW0 + 0.4, cowl - 0.4]);
  const rc = curve(rp);
  const top = (z) => Math.max(belt(z) + 0.012, rc(z));
  const plan = (z) => {
    let w = hw;
    const a = z - (zF - st.cF);
    if (a > 0) {
      const t = Math.min(1, a / st.cF);
      w -= st.cF * st.kF * (1 - Math.sqrt(1 - t * t));
    }
    const b = zR + st.cR - z;
    if (b > 0) {
      const t = Math.min(1, b / st.cR);
      w -= st.cR * st.kR * (1 - Math.sqrt(1 - t * t));
    }
    return w;
  };
  const sill = curve([[zR, yS + st.liftR], [zR + st.bumpR + 0.1, yS, 0.12], [zF - st.bumpF - 0.1, yS, 0.12], [zF, yS + st.liftF]]);
  const arches = [];
  let xIn = hw - 0.12;
  for (let i = 0; i < def.axles.length; i++) {
    const a = def.axles[i];
    if (a.track <= 0) continue;
    if (!st.noArch && a.z > zR + 0.15 && a.z < zF - 0.15) {
      arches.push({ z: a.z, y: a.r, R: a.r * (a.dual ? 1.06 : 1.12) + 0.03, flare: st.flare });
      xIn = Math.min(xIn, a.track / 2 - a.w * (a.dual ? 1.1 : 0.55) - 0.05);
    }
  }
  const gOf = (z) => clamp01((top(z) - belt(z)) / 0.3);
  const wtOf = (z) => Math.max(0.1, plan(z) - lerp(st.hoodIn, st.tum, gOf(z)));

  // ---- section ----
  const sec = (z, out) => {
    const w = plan(z);
    const ys = sill(z);
    let ya = ys;
    let fl = 0;
    for (let i = 0; i < arches.length; i++) {
      const a = arches[i];
      const dz = z - a.z;
      if (Math.abs(dz) < a.R) ya = Math.max(ya, a.y + Math.sqrt(a.R * a.R - dz * dz));
      const t = Math.abs(dz) / (a.R * 1.45);
      if (t < 1) fl = Math.max(fl, a.flare * (1 - t * t) * (1 - t * t));
    }
    const yb = belt(z);
    const yt = Math.max(yb + 0.004, top(z));
    const gh = yt - yb;
    const g = clamp01(gh / 0.3);
    // the shoulder crease rides over a tall wheel arch (low sports cars: fender bulge)
    const ysh = Math.max(ys + 0.12, yb - st.shoulder, Math.min(yb - 0.025, ya + 0.08));
    const wt = Math.max(0.1, w - lerp(st.hoodIn, st.tum, g));
    const cr = lerp(st.hoodCrown, st.crown, g);
    const xin = Math.min(xIn, w - 0.08);
    const ya4 = Math.min(ya + 0.05, ysh - 0.03);
    const ya3 = Math.min(ya, ya4 - 0.012);
    const set = (c, x, y) => {
      out[c][0] = x;
      out[c][1] = y;
    };
    set(0, 0, ys);
    set(1, xin, ys);
    set(2, xin, Math.max(ys, ya3));
    set(3, w - 0.045 + fl, Math.max(ys, ya3));
    set(4, w - 0.01 + fl, ya4);
    set(5, w + fl * 0.75 + st.bulge, Math.max(ya4 + 0.015, lerp(ys, ysh, 0.5)));
    set(6, w + fl * 0.3 + st.bulge * 0.6, ysh);
    set(7, w - st.beltIn, yb);
    const x8 = w - st.beltIn - 0.022;
    const y8 = yb + Math.min(0.02, gh * 0.25);
    set(8, x8, y8);
    const x10 = wt + Math.min(0.03, 0.01 + gh * 0.1);
    const y10 = yt - Math.min(0.065, gh * 0.3);
    set(10, x10, y10);
    const f9 = st.winGap > 0 ? clamp01((yt - st.winGap - y8) / Math.max(1e-4, y10 - y8)) : 0.5;
    set(9, lerp(x8, x10, f9) + 0.012 * g * Math.sin(f9 * PI), lerp(y8, y10, f9));
    set(11, wt, yt);
    set(12, wt * 0.7, yt + cr * 0.55);
    set(13, wt * 0.36, yt + cr * 0.88);
    set(14, 0, yt + cr);
  };
  const at = (z) => {
    const o = [];
    for (let i = 0; i < 15; i++) o.push([0, 0]);
    sec(z, o);
    return o;
  };

  // ---- doors / windows / pillars ----
  const doors = [];
  if (st.doorList) for (let i = 0; i < st.doorList.length; i++) doors.push(Object.assign({}, st.doorList[i]));
  else if (st.dF) {
    const z1 = zW0 + st.dF[0];
    doors.push({ n: 'F', z0: z1 - st.dF[1], z1, kind: st.scissor ? 'scissor' : 'hinge' });
    if (st.dR) doors.push({ n: st.slide ? 'S' : 'R', z0: z1 - st.dF[1] - st.dR, z1: z1 - st.dF[1], kind: st.slide ? 'slide' : 'hinge', leftOnly: st.slide === 'left' });
  }
  const wins = [];
  const pillars = [];
  if (st.winList) for (let i = 0; i < st.winList.length; i++) wins.push(st.winList[i]);
  else {
    for (let i = 0; i < doors.length; i++) {
      const dr = doors[i];
      if (dr.noWin) continue;
      wins.push({ z0: dr.z0 + (i < doors.length - 1 || st.quarter ? 0.04 : 0.05), z1: i === 0 ? dr.z1 : dr.z1 - 0.04, bone: 'door' + dr.n + 'L', pane: 'side' + dr.n, tint: dr.tint });
      if (i > 0) pillars.push(dr.z1);
    }
    if (st.quarter && doors.length) {
      const last = doors[doors.length - 1];
      wins.push({ z0: hasRG ? zR0 + st.dPillar : zR + 0.12, z1: last.z0 - 0.04, bone: 'body', pane: 'sideQ', tint: st.tintRear });
      pillars.push(last.z0);
    }
  }
  if (st.pillarList) for (let i = 0; i < st.pillarList.length; i++) pillars.push(st.pillarList[i]);

  // ---- bones / joints (before the loft: rules resolve bone names) ----
  const seats = def.seats || [];
  const seatFor = (side, dr) => {
    let best = -1;
    let bd = 1e9;
    for (let i = 0; i < seats.length; i++) {
      const s = seats[i];
      if (Math.abs(s.x) < 0.05 || Math.sign(s.x) !== side) continue;
      if (s.z < dr.z0 - 0.7 || s.z > dr.z1 + 0.3) continue;
      const dd = Math.abs(s.z - (dr.z0 + dr.z1) * 0.5);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    }
    return best;
  };
  for (let i = 0; i < doors.length; i++) {
    const dr = doors[i];
    for (const side of [-1, 1]) {
      if (dr.leftOnly && side < 0) continue;
      if (dr.rightOnly && side > 0) continue;
      const name = 'door' + dr.n + (side > 0 ? 'L' : 'R');
      const zh = dr.kind === 'slide' ? (dr.z0 + dr.z1) / 2 : dr.kind === 'rear' ? dr.z0 : dr.z1;
      k.bone(name, 'body', [side * (plan(zh) - 0.03), (yS + belt(zh)) / 2, zh]);
      const kind = dr.kind === 'rear' ? 'hinge' : dr.kind;
      const dir = dr.kind === 'rear' ? (side > 0 ? 1 : -1) : undefined;
      k.joint(name, name, kind, { side: side > 0 ? 'left' : 'right', door: true, seat: seatFor(side, dr), max: dr.max || (kind === 'scissor' ? 1.25 : 1.15), len: dr.z1 - dr.z0 + 0.06, dir });
    }
  }
  const hasBonnet = st.hood > 0.4 && st.bonnet !== false;
  if (hasBonnet) {
    k.bone('bonnet', 'body', [0, cowl + 0.02, zW0 + 0.03]);
    k.joint('bonnet', 'bonnet', 'lift', { max: 0.95 });
  }
  const bootKind = st.rear === 'boot' && st.deckLen > 0.3 ? 'boot' : st.rear === 'hatch' ? 'hatch' : null;
  if (bootKind === 'boot') {
    k.bone('boot', 'body', [0, deck + 0.01, zR1 - 0.03]);
    k.joint('boot', 'boot', 'lift', { dir: -1, max: 1.0 });
  } else if (bootKind === 'hatch') {
    k.bone('hatch', 'body', [0, roofR, (hasRG ? zR0 : zR + 0.1) - 0.03]);
    k.joint('hatch', 'hatch', 'lift', { dir: -1, max: 1.15 });
  }
  if (st.bumpF > 0.05) k.bone('bumperFront', 'body', [0, yS + 0.2, zF - 0.15]);
  if (st.bumpR > 0.05) k.bone('bumperRear', 'body', [0, yS + 0.2, zR + 0.15]);

  // ---- rules (first match wins) ----
  const T = st.baseTone !== undefined ? st.baseTone : TONE.P1;
  const DT = st.doorTone !== undefined ? st.doorTone : T;
  const BT = st.bumpTone !== undefined ? st.bumpTone : T;
  const gc1 = st.winGap > 0 ? 9 : 10;
  const R = st.preRules ? st.preRules.slice() : [];
  if (st.bumpF > 0.05) R.push({ z0: zF - st.bumpF, z1: zF + 1, c0: 0, c1: 6, bone: 'bumperFront', tone: BT, lines: 'zlo chi' });
  if (st.bumpR > 0.05) R.push({ z0: zR - 1, z1: zR + st.bumpR, c0: 0, c1: 6, bone: 'bumperRear', tone: BT, lines: 'zhi chi' });
  R.push({ z0: -99, z1: 99, c0: 0, c1: 3, tone: TONE.BLACK });
  R.push({ z0: zW1, z1: zW0, c0: 11, c1: 14, slot: 'glass', pane: 'windscreen', zone: 'front', glassSw: 'glassWind', capSlot: 'paint', capTone: T });
  if (hasRG) R.push({ z0: zR1, z1: zR0, c0: 11, c1: 14, slot: 'glass', pane: 'rear', zone: 'rear', glassSw: 'glassTint', bone: bootKind === 'hatch' ? 'hatch' : undefined, capSlot: 'paint', capTone: T });
  for (let i = 0; i < pillars.length; i++) R.push({ z0: pillars[i] - 0.04, z1: pillars[i] + 0.04, c0: 7, c1: gc1, tone: st.pillarTone !== undefined ? st.pillarTone : TONE.GLOSS });
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    R.push({ z0: w.z0, z1: w.z1, c0: 8, c1: w.c1 || gc1, slot: 'glass', pane: w.pane, sided: true, zone: 'side', glassSw: w.tint ? 'glassTint' : 'glassClear', bone: w.bone });
  }
  for (let i = 0; i < doors.length; i++) {
    const dr = doors[i];
    const b = 'door' + dr.n + 'L';
    R.push({ z0: dr.z0, z1: dr.z1, c0: 7, c1: 8, tone: TONE.BLACK, bone: b });
    if (st.winGap > 0) R.push({ z0: dr.z0, z1: dr.z1, c0: 9, c1: 10, tone: DT, bone: b, lines: 'zlo zhi chi' });
    R.push({ z0: dr.z0, z1: dr.z1, c0: 4, c1: 5, tone: st.lowTone !== undefined ? st.lowTone : DT, bone: b, lines: 'zlo zhi clo' });
    R.push({ z0: dr.z0, z1: dr.z1, c0: 5, c1: 6, tone: st.bandTone !== undefined ? st.bandTone : DT, bone: b, lines: 'zlo zhi' });
    R.push({ z0: dr.z0, z1: dr.z1, c0: 6, c1: 7, tone: DT, bone: b, lines: 'zlo zhi' });
  }
  if (hasBonnet) {
    if (st.stripe) R.push({ z0: zW0 + 0.03, z1: zF + 1, c0: 12.9, c1: 14, tone: TONE.P2, bone: 'bonnet' });
    R.push({ z0: zW0 + 0.03, z1: zF + 1, c0: 7, c1: 14, tone: st.hoodTone !== undefined ? st.hoodTone : T, bone: 'bonnet', lines: 'zlo clo' });
  }
  if (bootKind === 'boot') {
    if (st.stripe) R.push({ z0: zR - 1, z1: zR1 - 0.03, c0: 12.9, c1: 14, tone: TONE.P2, bone: 'boot' });
    R.push({ z0: zR - 1, z1: zR1 - 0.03, c0: 7, c1: 14, tone: st.bootTone !== undefined ? st.bootTone : T, bone: 'boot', lines: 'zhi clo' });
  } else if (bootKind === 'hatch') {
    const zt = (hasRG ? zR0 : zR + 0.1) - 0.03;
    R.push({ z0: zR1 - 0.03, z1: zt, c0: 10, c1: 14, tone: T, bone: 'hatch', lines: 'zhi' });
    R.push({ z0: zR - 1, z1: zR1 - 0.03, c0: 7, c1: 14, tone: T, bone: 'hatch', lines: 'clo' });
  }
  if (st.stripe) R.push({ z0: -99, z1: 99, c0: 12.9, c1: 14, tone: TONE.P2 });
  if (st.roofTone !== undefined) R.push({ z0: zR0 - 0.02, z1: zW1 + 0.02, c0: 10, c1: 14, tone: st.roofTone });
  if (st.upTone !== undefined) R.push({ z0: zR1, z1: zW0, c0: 7, c1: 14, tone: st.upTone });
  if (st.flareTone !== undefined) for (let i = 0; i < arches.length; i++) R.push({ z0: arches[i].z - arches[i].R * 1.3, z1: arches[i].z + arches[i].R * 1.3, c0: 3, c1: 5.9, tone: st.flareTone });
  if (st.lowTone !== undefined) R.push({ z0: -99, z1: 99, c0: 3, c1: 5, tone: st.lowTone });
  if (st.bandTone !== undefined) R.push({ z0: -99, z1: 99, c0: 5, c1: 6, tone: st.bandTone });
  if (st.extraRules) for (let i = 0; i < st.extraRules.length; i++) R.push(st.extraRules[i]);
  if (T !== TONE.P1) R.push({ z0: -99, z1: 99, c0: 0, c1: 14, tone: T });

  // ---- stations ----
  const zs = [];
  const add = (z, l1) => {
    if (z > zR - 1e-6 && z < zF + 1e-6) zs.push([z, l1 ? 1 : 0]);
  };
  add(zR, 1);
  add(zF, 1);
  for (const f of [0.15, 0.42, 0.72, 1]) {
    add(zF - st.cF * f, f === 0.42);
    add(zR + st.cR * f, f === 0.42);
  }
  for (let i = 0; i < arches.length; i++) {
    const a = arches[i];
    add(a.z - a.R - 0.02, 1);
    add(a.z + a.R + 0.02, 1);
    for (let j = 0; j <= 7; j++) add(a.z + a.R * Math.cos((PI * j) / 7), j === 2 || j === 5);
  }
  add(zW0, 1);
  add(zW1, 1);
  add(lerp(zW0, zW1, 0.5), 0);
  add(zW0 + 0.03, 0);
  if (hasRG) {
    add(zR0, 1);
    add(zR1, 1);
    add(lerp(zR0, zR1, 0.5), 0);
    add(zR0 - 0.03, 0);
    add(zR1 - 0.03, 0);
  }
  add(zF - st.bumpF, 0);
  add(zR + st.bumpR, 0);
  if (hasBonnet) add(lerp(zW0, zF, 0.5), 1);
  for (let i = 0; i < doors.length; i++) {
    add(doors[i].z0, 0);
    add(doors[i].z1, 0);
  }
  for (let i = 0; i < wins.length; i++) {
    add(wins[i].z0, 0);
    add(wins[i].z1, 0);
  }
  for (let i = 0; i < pillars.length; i++) {
    add(pillars[i] - 0.04, 0);
    add(pillars[i] + 0.04, 0);
  }
  if (st.keys) for (let i = 0; i < st.keys.length; i++) add(st.keys[i], 0);
  zs.sort((a, b) => a[0] - b[0]);
  const rows = [];
  for (let i = 0; i < zs.length; i++) {
    const p = zs[i];
    const last = rows[rows.length - 1];
    if (last && p[0] - last[0] < 0.012) {
      if (p[1] && !last[1]) last[0] = p[0];
      last[1] = last[1] || p[1];
      continue;
    }
    if (last && p[0] - last[0] > 0.36) {
      const n = Math.ceil((p[0] - last[0]) / 0.32);
      for (let j = 1; j < n; j++) rows.push([lerp(last[0], p[0], j / n), 0]);
    }
    rows.push([p[0], p[1]]);
  }
  rows[0][0] = zR;
  rows[rows.length - 1][0] = zF;
  const zsArr = rows.map((r) => r[0]);
  const rows1 = [];
  for (let i = 0; i < rows.length; i++) if (rows[i][1]) rows1.push(i);

  k.loft({
    zs: zsArr,
    C: 15,
    section: sec,
    creaseCols: [3, 6, 7, 8, 10, 11],
    creaseZ: [zW0].concat(hasRG ? [zR1] : []),
    rules: R,
    rows1,
    cols1: [0, 2, 3, 6, 7, 11, 14],
  });

  const B = {
    def, st, k, H, hw, zF, zR, zW0, zW1, zR0, zR1, yS, nose, cowl, deck, tail, roof, roofR, hasRG,
    belt, top, plan, sill, at, wt: wtOf, doors, arches, T, bootKind, hasBonnet, xIn,
    beltMid: belt((zW0 + zR1) * 0.5),
  };
  underbody(k, B);
  return B;
}

/**
 * underbody(k, B) — what you see when the vehicle lies on its side or roof (LOD0, minor): a dark
 * floor pan under the loft floor (which alone reads as a black hole into the cabin), sill rails,
 * axle subframes, engine sump + gearbox, drive shaft, exhaust line with silencer and the fuel
 * tank. Sized from the body (B) and the axles; ~150 tris.
 */
function underbody(k, B) {
  if (k.lod !== 0 || B.st.underbody === false) return;
  const def = B.def;
  const st = B.st;
  const y = B.yS;
  const xi = Math.max(0.22, B.xIn - 0.02);
  const z0 = B.zR + Math.max(0.1, st.bumpR * 0.6);
  const z1 = B.zF - Math.max(0.1, st.bumpF * 0.6);
  const len = z1 - z0;
  if (!(len > 0.8)) return;
  const mid = (z0 + z1) / 2;
  const M = { minor: true };
  const o = (sw, x, yy, z) => Object.assign({ at: [x, yy, z], sw }, M);
  // floor pan with a centre tunnel
  k.box('detail', xi * 2, 0.02, len, o('intDark', 0, y - 0.012, mid));
  k.box('detail', Math.min(0.34, xi * 0.5), 0.035, len * 0.7, o('under', 0, y - 0.035, mid));
  // sill rails
  for (const sgn of [1, -1]) k.box('detail', 0.08, 0.05, len * 0.9, o('darkAlloy', sgn * (xi - 0.07), y - 0.04, mid));
  // axle subframes / beams
  const ax = B.arches;
  let zFront = z1 - 0.5;
  let zRear = z0 + 0.5;
  if (ax.length) {
    zFront = -1e9;
    zRear = 1e9;
    for (let i = 0; i < ax.length; i++) {
      zFront = Math.max(zFront, ax[i].z);
      zRear = Math.min(zRear, ax[i].z);
      k.box('detail', xi * 2 + 0.16, 0.07, 0.14, o('darkAlloy', 0, Math.max(y - 0.06, ax[i].y * 0.75), ax[i].z));
    }
  }
  const electric = def.engine === 'electric' || def.engine === 'hover';
  const rearEngine = !!st.midEngine || def.class === 'bus';
  if (electric) {
    // battery pack between the axles
    k.box('detail', xi * 1.7, 0.06, Math.max(0.6, (zFront - zRear) * 0.72), o('darkAlloy', 0, y - 0.045, (zFront + zRear) / 2));
    return;
  }
  // engine sump + gearbox
  const ze = rearEngine ? Math.min(zRear - 0.15, z0 + 0.75) : Math.max(zFront + 0.05, z1 - 0.75);
  const dir = rearEngine ? 1 : -1; // gearbox towards the middle of the car
  k.box('detail', Math.min(0.62, xi * 1.2), 0.1, 0.5, o('engine', 0.04, y - 0.06, ze));
  k.box('detail', 0.3, 0.09, 0.42, o('steel', 0.04, y - 0.05, ze + dir * 0.48));
  // drive shaft + differential on a driven axle away from the engine
  const drive = def.driveType || 'fwd';
  const far = rearEngine ? zFront : zRear;
  if ((drive === 'rwd' && !rearEngine) || drive === 'awd') {
    const a = ze + dir * 0.7;
    k.cyl('detail', 0.035, 0.035, Math.abs(far - a), Object.assign({ at: [0.04, y - 0.05, (far + a) / 2], axis: 'z', sw: 'steel', seg: 5, open: true }, M));
    k.box('detail', 0.26, 0.16, 0.24, o('steel', 0.04, y - 0.07, far));
  }
  // exhaust line (kerb side) + silencer; fuel tank on the other side ahead of the rear axle
  const xe = -Math.min(xi - 0.2, 0.42);
  const eA = rearEngine ? ze : ze + dir * 0.3;
  const eB = z0 + 0.05;
  if (Math.abs(eA - eB) > 0.5) {
    k.cyl('detail', 0.03, 0.03, Math.abs(eA - eB), Object.assign({ at: [xe, y - 0.055, (eA + eB) / 2], axis: 'z', sw: 'exhaust', seg: 5, open: true }, M));
    const zm = rearEngine ? (eA + eB) / 2 : Math.min(zRear - 0.2, z0 + 0.7) > eB + 0.2 ? Math.max(eB + 0.3, zRear - 0.55) : (eA + eB) / 2;
    k.rbox('detail', 0.24, 0.12, Math.min(0.6, Math.abs(eA - eB) * 0.4), 0.04, o('exhaust', xe, y - 0.07, zm));
  }
  const zt = rearEngine ? (zFront + zRear) / 2 : zRear + Math.min(0.75, (zFront - zRear) * 0.3);
  k.box('detail', Math.min(0.6, xi * 0.9), 0.1, Math.min(0.7, len * 0.2), o('under', Math.min(xi - 0.36, 0.3), y - 0.06, zt));
}

/** underside skin of a lid (bonnet / boot), 3–5 cm under the belt line, following it */
function lidSkin(k, B, z0, z1, bone) {
  const pts = [];
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const z = lerp(z0, z1, i / n);
    pts.push([z, B.belt(z) - 0.03]);
  }
  for (let i = n; i >= 0; i--) {
    const z = lerp(z0, z1, i / n);
    pts.push([z, B.belt(z) - 0.055]);
  }
  const w = 2 * Math.min(B.plan(z0), B.plan(z1)) - 0.2;
  k.prism('paint', pts, w, { tone: TONE.P1, bone, minor: true });
}

/** engine bay under the bonnet, boot tub under the boot lid (seen with the lids open; LOD0 only) */
function bays(k, B) {
  const st = B.st;
  const xi = Math.max(0.25, B.xIn - 0.02);
  const engine = (zc, yb, len) => {
    k.rbox('detail', xi * 1.05, 0.16, len, 0.03, { at: [0.04, yb + 0.08, zc], sw: 'engine', minor: true });
    k.box('detail', xi * 0.7, 0.04, len * 0.8, { at: [0.04, yb + 0.17, zc], sw: 'black', minor: true });
    k.box('detail', 0.2, 0.16, 0.15, { at: [-(xi - 0.16), yb + 0.08, zc - len * 0.25], sw: 'black', minor: true });
    k.box('detail', 0.1, 0.12, 0.1, { at: [xi - 0.1, yb + 0.06, zc - len * 0.3], sw: 'white', minor: true });
  };
  if (B.hasBonnet) {
    lidSkin(k, B, B.zW0 + 0.06, B.zF - 0.08, 'bonnet');
    const z0 = B.zW0 + 0.04;
    const z1 = B.zF - Math.max(0.12, st.bumpF) - 0.04;
    const y1 = Math.min(B.belt(z0), B.belt(z1)) - 0.12;
    const y0 = B.yS + 0.05;
    if (z1 - z0 > 0.3 && y1 - y0 > 0.12) {
      k.box('detail', xi * 2, y1 - y0, z1 - z0, { at: [0, (y0 + y1) / 2, (z0 + z1) / 2], sw: 'under', minor: true });
      if (!st.midEngine) engine((z0 + z1) / 2, y1 - 0.06, (z1 - z0) * 0.55);
    }
  }
  if (B.bootKind === 'boot') {
    lidSkin(k, B, B.zR + 0.08, B.zR1 - 0.06, 'boot');
    const z0 = B.zR + Math.max(0.12, st.bumpR) + 0.04;
    const z1 = B.zR1 - 0.04;
    const y1 = Math.min(B.belt(z0), B.belt(z1)) - 0.08;
    const y0 = B.yS + 0.08;
    if (z1 - z0 > 0.3 && y1 - y0 > 0.12) {
      k.box('detail', xi * 2, y1 - y0, z1 - z0, { at: [0, (y0 + y1) / 2, (z0 + z1) / 2], sw: st.midEngine ? 'under' : 'carpet', minor: true });
      if (st.midEngine) engine((z0 + z1) / 2, y1 - 0.06, (z1 - z0) * 0.6);
    }
  }
}

/** collision: lower body box + cabin box */
function bodyColliders(k, B, o) {
  const len = B.zF - B.zR;
  const bm = B.beltMid;
  k.collider('box', [B.hw * 0.97, (bm - B.yS) / 2, len * 0.49], [0, (bm + B.yS) / 2, (B.zF + B.zR) / 2]);
  const zf = (B.zW0 + B.zW1) / 2;
  const zb = B.hasRG ? (B.zR0 + B.zR1) / 2 : B.zR + 0.05;
  const top = (o && o.top) || B.roof;
  if (top > bm + 0.1) k.collider('box', [B.wt((zf + zb) / 2) * 0.96, (top - bm) / 2, Math.max(0.2, (zf - zb) / 2)], [0, (top + bm) / 2, (zf + zb) / 2]);
}

// =================================================================================================
// Car parts: front, rear, interior, doors, roof equipment
// =================================================================================================

function carFront(k, B) {
  const st = B.st;
  const zF = B.zF;
  const wF = B.plan(zF - 0.03);
  const noseY = B.belt(zF - 0.05);
  const hy = st.headY !== undefined ? st.headY : noseY - st.headH / 2 - 0.035;
  const hwid = st.head === 'round' ? st.headH : st.headW;
  const hx = st.headX !== undefined ? st.headX : Math.max(0.25, wF - hwid / 2 - 0.06);
  if (st.head === 'round' || st.head === 'twin') {
    const r = st.headH;
    lamp(k, 'head_round', hx, hy, zF, r, r, LID.HEAD, COL.head, { bezel: st.bumpTone === TONE.CHROME ? 'chrome' : 'satin' });
    if (st.head === 'twin') lamp(k, 'head_round', hx - r - 0.04, hy, zF, r * 0.85, r * 0.85, LID.HIGH, COL.head, {});
  } else lamp(k, 'head_' + st.head, hx, hy, zF, st.headW, st.headH, LID.HEAD, COL.head, {});
  if (st.drl) k.quad('light', hwid * 0.9, 0.016, { at: [hx, hy - st.headH / 2 - 0.016, zF + 0.008], rect: 'led', lid: LID.DRL, col: COL.drl, mirror: true, minor: true });
  // indicators
  const ix = Math.min(wF - 0.07, hx + hwid / 2 - 0.02);
  lamp(k, 'ind', ix, hy - st.headH / 2 - 0.055, zF, 0.1, 0.045, LID.IND_L, COL.ind, { noBezel: true });
  k.halo([ix, hy - st.headH / 2 - 0.055, zF + 0.04], 0.22, COL.ind, 0.6, LID.IND_L, 0, { mirror: true });
  k.headlightPos.push([hx, hy, zF + 0.02], [-hx, hy, zF + 0.02]);
  headGlow(k, hx, hy, zF, st.coneLen);
  k.glowPool([0, 0.05, zF + 6.6], Math.min(5.4, B.hw * 5.2), 13, COL.head, HEAD_POOL, LID.HEAD, 0.14);
  // grille + badge
  const gTop = Math.min(hy + st.headH * 0.2, noseY - 0.05);
  const gBot = st.grilleBot !== undefined ? st.grilleBot : Math.max(B.sill(zF) + 0.12, hy - st.headH - 0.08);
  const gw = st.grilleW || Math.max(0.3, (hx - hwid / 2 - 0.05) * 2);
  if (gTop - gBot > 0.04) {
    k.quad('detail', gw, gTop - gBot, { at: [0, (gTop + gBot) / 2, zF + 0.005], rect: st.grille, bone: st.bumpF > 0.05 && gTop < noseY - st.shoulder ? 'bumperFront' : undefined, col1: 0x111214 });
    if (st.badge !== false) k.quad('detail', 0.11, 0.055, { at: [0, (gTop + gBot) / 2, zF + 0.008], rect: 'badge', minor: true });
  }
  // lower intake
  const iy = B.sill(zF) + 0.1;
  if (st.intake !== false) k.quad('detail', Math.min(1.1, wF * 1.2), 0.09, { at: [0, iy, zF + 0.005], rect: 'grille_mesh', bone: st.bumpF > 0.05 ? 'bumperFront' : undefined, minor: true });
  plate(k, 0, iy + 0.13 + (st.plateDy || 0), zF, false, st.bumpF > 0.05 ? 'bumperFront' : undefined);
  // wipers
  for (let i = 0; i < (st.wipers || 0); i++) {
    const x = i === 0 ? -0.22 : 0.3;
    k.box('detail', 0.5, 0.012, 0.02, { at: [x, B.cowl + 0.03, B.zW0 - 0.06], rot: [0, 0.08, 0.06], sw: 'satin', minor: true });
  }
}

function carRear(k, B) {
  const st = B.st;
  const zR = B.zR;
  const wR = B.plan(zR + 0.03);
  const tailTop = B.belt(zR + 0.05);
  const ty = st.tailY !== undefined ? st.tailY : tailTop - st.tailH / 2 - 0.04;
  const tx = st.tailX !== undefined ? st.tailX : Math.max(0.25, wR - st.tailW / 2 - 0.04);
  lamp(k, 'tail_' + st.tailL, tx, ty, zR, st.tailW, st.tailH, LID.TAIL, COL.tail, {});
  // reverse + indicator
  lamp(k, 'led', tx - st.tailW / 2 + 0.06, ty - st.tailH / 2 - 0.035, zR, 0.1, 0.035, LID.REVERSE, COL.rev, { noBezel: true, minor: true });
  lamp(k, 'ind', tx + st.tailW / 2 - 0.06, ty - st.tailH / 2 - 0.035, zR, 0.08, 0.035, LID.IND_L, COL.ind, { noBezel: true });
  k.taillightPos.push([tx, ty, zR - 0.02], [-tx, ty, zR - 0.02]);
  tailGlow(k, tx, ty, zR);
  k.halo([tx + st.tailW / 2 - 0.06, ty - st.tailH / 2 - 0.035, zR - 0.04], 0.2, COL.ind, 0.6, LID.IND_L, PI, { mirror: true });
  k.glowPool([0, 0.03, zR - 1.3], Math.min(2.8, B.hw * 2.6), 2.2, COL.tail, 0.14, LID.TAIL);
  k.glowPool([0, 0.03, zR - 2.2], 2.2, 3.4, COL.rev, 0.14, LID.REVERSE);
  // third brake light
  if (B.hasRG && st.thirdBrake !== false) k.quad('light', 0.34, 0.025, { at: [0, B.roofR - 0.05, B.zR0 - 0.03], rot: [-0.6, PI, 0], rect: 'led', lid: LID.TAIL, col: COL.tail, bone: B.bootKind === 'hatch' ? 'hatch' : undefined, minor: true });
  const py = st.plateRY !== undefined ? st.plateRY : B.bootKind === 'boot' ? B.deck - 0.2 : B.sill(zR) + 0.3;
  const pbone = B.bootKind === 'boot' && py > B.deck - 0.3 ? 'boot' : B.bootKind === 'hatch' && py > B.sill(zR) + 0.35 ? 'hatch' : st.bumpR > 0.05 ? 'bumperRear' : undefined;
  plate(k, 0, py, zR, true, pbone);
  if (st.exhaust !== false) {
    const ex = st.exhaustX !== undefined ? st.exhaustX : -(wR - 0.35);
    exhaust(k, ex, B.sill(zR) + 0.04, zR + 0.02, st.exhaustR || 0.035);
    if (st.twinExhaust) exhaust(k, -ex, B.sill(zR) + 0.04, zR + 0.02, st.exhaustR || 0.035);
  }
}

/** cabin: tub (inside-out, open top), headliner, dashboard, gauges, steering wheel, seats, door cards */
function cabin(k, B) {
  const st = B.st;
  const def = B.def;
  const seats = def.seats || [];
  if (!seats.length) return;
  const floor = B.yS + 0.06;
  let minZ = 1e9;
  for (let i = 0; i < seats.length; i++) minZ = Math.min(minZ, seats[i].z);
  const zb = Math.max(B.zR + 0.15, minZ - (st.cargoBay ? 1.6 : 0.5));
  const zf = B.zW0 - 0.04;
  let wmin = 1e9;
  for (let i = 0; i <= 6; i++) wmin = Math.min(wmin, B.plan(lerp(zb, zf, i / 6)));
  const xi = wmin - 0.08;
  const bm = Math.min(B.beltMid, B.belt(zf)) + 0.02;
  k.rbox('detail', xi * 2, bm - floor, zf - zb, 0.05, { at: [0, (bm + floor) / 2, (zf + zb) / 2], inside: true, open: ['py'], sw: st.trim, minor: true });
  // headliner
  const zh0 = B.hasRG ? B.zR0 : B.zR + 0.1;
  k.quad('detail', B.wt((B.zW1 + zh0) / 2) * 2 - 0.06, B.zW1 - zh0 + 0.25, { at: [0, B.roof - 0.045, (B.zW1 + zh0) / 2], rot: [HALF, 0, 0], sw: st.trim === 'intBeige' ? 'intBeige' : 'intGrey', minor: true });
  k.quad('light', 0.2, 0.08, { at: [0, B.roof - 0.05, B.zW1 - 0.25], rot: [HALF, 0, 0], lid: LID.INTERIOR, col: COL.int, minor: true });
  // dashboard
  const dashTop = B.cowl + 0.02;
  k.rbox('detail', xi * 2, 0.24, 0.5, 0.06, { at: [0, dashTop - 0.12, zf - 0.27], sw: 'dash', minor: true });
  const drv = seats[0];
  const dx = drv.x;
  // gauges in front of the driver (right-hand drive: x < 0)
  k.quad('light', 0.3, 0.12, { at: [dx, dashTop + 0.02, zf - 0.53], rot: [0.5, PI, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  k.quad('light', 0.2, 0.1, { at: [0, dashTop - 0.06, zf - 0.525], rot: [0.2, PI, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  if (st.steer !== false) {
    const sy = st.steerHigh ? drv.h + 0.36 : Math.min(dashTop - 0.06, drv.h + 0.36);
    const sz = Math.min(zf - 0.6, drv.z + 0.46);
    steeringWheel(k, dx, sy, sz, 0.18, 0.42, { column: 0.3 });
  }
  seatsGeo(k, def, st.seat, { floor });
  // door cards
  for (let i = 0; i < B.doors.length; i++) {
    const dr = B.doors[i];
    const zm = (dr.z0 + dr.z1) / 2;
    const bl = B.belt(zm);
    k.box('detail', 0.04, bl - B.yS - 0.12, dr.z1 - dr.z0 - 0.06, { at: [B.plan(zm) - 0.075, (bl + B.yS) / 2 + 0.03, zm], sw: st.trim, bone: 'door' + dr.n + 'L', mirror: !dr.leftOnly, minor: true });
  }
}

/** mirrors + door handles */
function carDoorDetails(k, B) {
  const st = B.st;
  const front = B.doors[0];
  if (st.mirrors && front) {
    const zm = Math.min(front.z1 - 0.1, B.zW0 - 0.08);
    const wm = B.plan(zm);
    const ym = B.belt(zm) + 0.07;
    const big = st.mirrors === 'truck';
    const bone = 'door' + front.n + 'L';
    if (big) {
      k.box('detail', 0.03, 0.03, 0.2, { at: [wm + 0.06, ym + 0.1, zm + 0.02], rot: [0, 0.6, 0], sw: 'black', bone, mirror: true });
      k.box('detail', 0.09, 0.34, 0.06, { at: [wm + 0.14, ym + 0.05, zm + 0.08], sw: 'black', bone, mirror: true });
      k.quad('detail', 0.08, 0.3, { at: [wm + 0.14, ym + 0.05, zm + 0.049], rot: [0, PI, 0], sw: 'mirror', bone, mirror: true, minor: true });
    } else {
      k.box('detail', 0.1, 0.025, 0.05, { at: [wm + 0.03, ym - 0.02, zm], sw: 'black', bone, mirror: true, minor: true });
      lbox(k, 'paint', 0.16, 0.11, 0.08, 0.03, { at: [wm + 0.11, ym, zm], tone: st.mirrorTone !== undefined ? st.mirrorTone : B.T, bone, mirror: true });
      k.quad('detail', 0.13, 0.085, { at: [wm + 0.11, ym, zm - 0.041], rot: [0, PI, 0], sw: 'mirror', bone, mirror: true, minor: true });
      if (st.mirrorInd !== false) k.quad('light', 0.07, 0.018, { at: [wm + 0.16, ym - 0.03, zm + 0.01], rot: [0, HALF, 0], lid: LID.IND_L, col: COL.ind, bone, mirror: true, minor: true });
    }
  }
  for (let i = 0; i < B.doors.length; i++) {
    const dr = B.doors[i];
    if (dr.kind === 'scissor') continue;
    const zh = dr.kind === 'rear' ? dr.z0 + 0.16 : dr.z0 + 0.16;
    k.box('detail', 0.025, 0.028, 0.15, { at: [B.plan(zh) + B.st.bulge * 0.5 + 0.006, B.belt(zh) - 0.075, zh], sw: st.handle || 'chromeDark', bone: 'door' + dr.n + 'L', mirror: !dr.leftOnly, minor: true });
  }
}

function roofRails(k, B, o) {
  const z0 = B.zW1 - 0.15;
  const z1 = (B.hasRG ? B.zR0 : B.zR + 0.15) + 0.12;
  const x = B.wt((z0 + z1) / 2) - 0.06;
  const y = B.roof + 0.03;
  for (const s of [1, -1]) {
    k.tube('detail', [[s * x, y, z1], [s * x, y + 0.06, z1 + 0.12], [s * x, y + 0.06, z0 - 0.12], [s * x, y, z0]], 0.016, { sw: (o && o.sw) || 'aluDark', seg: 5, minor: true });
  }
  if (o && o.bars) for (const z of [z0 - 0.2, z1 + 0.2]) k.box('detail', x * 2, 0.025, 0.05, { at: [0, y + 0.065, z], sw: 'black', minor: true });
}

/** police / emergency light bar on the roof (siren channels A / B alternate) */
function lightBar(k, y, z, w, o) {
  const opt = o || {};
  const ca = opt.colA || COL.red;
  const cb = opt.colB || COL.red;
  k.box('detail', w, 0.05, 0.28, { at: [0, y + 0.03, z], sw: 'black' });
  for (const s of [1, -1]) {
    k.box('detail', 0.04, 0.04, 0.2, { at: [s * w * 0.42, y - 0.005, z], sw: 'black', minor: true });
    lbox(k, 'light', w / 2 - 0.08, 0.11, 0.24, 0.035, { at: [(s * (w / 2 + 0.08)) / 2, y + 0.11, z], lid: s > 0 ? LID.SIREN_A : LID.SIREN_B, col: s > 0 ? ca : cb, single: true });
    const c = s > 0 ? ca : cb;
    const lid = s > 0 ? LID.SIREN_A : LID.SIREN_B;
    const x = (s * (w / 2 + 0.08)) / 2;
    k.halo([x, y + 0.11, z + 0.14], 1.5, c, 0.55, lid, 0);
    k.halo([x, y + 0.11, z - 0.14], 1.5, c, 0.55, lid, PI);
    k.halo([x + s * w * 0.25, y + 0.11, z], 1.3, c, 0.45, lid, s * HALF);
    k.sirenPos.push([x, y + 0.11, z]);
  }
  k.box('detail', 0.16, 0.1, 0.25, { at: [0, y + 0.1, z], sw: 'black' });
  if (opt.sign) k.quad('detail', 0.15, 0.06, { at: [0, y + 0.11, z + 0.128], rect: opt.sign, minor: true });
  k.glowPool([0, 0.03, z], 7, 9, ca, 0.07, LID.SIREN_A);
  k.glowPool([0, 0.03, z], 7, 9, cb, 0.07, LID.SIREN_B);
}

/** amber rotating beacon (BEACON channel pulses with the siren phase) */
function beacon(k, x, y, z, o) {
  k.cyl('detail', 0.07, 0.08, 0.04, { at: [x, y + 0.02, z], sw: 'black', seg: 8, minor: true });
  k.cyl('light', 0.06, 0.07, 0.1, { at: [x, y + 0.09, z], lid: LID.BEACON, col: (o && o.col) || COL.amber, seg: 8 });
  k.halo([x, y + 0.09, z + 0.08], 0.9, (o && o.col) || COL.amber, 0.5, LID.BEACON, 0);
  k.halo([x, y + 0.09, z - 0.08], 0.9, (o && o.col) || COL.amber, 0.5, LID.BEACON, PI);
  k.sirenPos.push([x, y + 0.09, z]);
}

function spareWheel(k, x, y, z, r, w, rim) {
  k.cyl('detail', r, r, w, { at: [x, y, z], axis: 'z', sw: 'rubber', seg: 16, minor: true });
  k.cyl('detail', r, r, w * 0.3, { at: [x, y, z - w * 0.36], axis: 'z', sw: 'rubber', seg: 16, only1: true });
  k.disc('detail', r * 0.62, { at: [x, y, z - w / 2 - 0.004], rot: [0, PI, 0], rect: 'rim_' + rim, seg: 14, minor: true });
}

// =================================================================================================
// Passenger-car styles (metres; heights are fractions of the vehicle height)
// =================================================================================================

const BASE = {
  hood: 1.3, screen: 0.7, deckLen: 0.7, rglass: 0.5,
  nose: 0.48, cowl: 0.6, deck: 0.64, tail: 0.6, noseDrop: 0.03,
  crown: 0.035, hoodCrown: 0.03, tum: 0.15, hoodIn: 0.1, shoulder: 0.1, beltIn: 0.03, bulge: 0.012,
  cF: 0.32, cR: 0.25, kF: 0.55, kR: 0.45, bumpF: 0.3, bumpR: 0.25, liftF: 0.12, liftR: 0.1,
  fRound: 0.22, fRoundB: 0.03, rRound: 0.2, rRoundB: 0.04, roofDrop: 0, flare: 0, winGap: 0, dPillar: 0.08,
  rear: 'boot', dF: [0.05, 1.05], dR: 0.88, slide: false, quarter: false,
  head: 'proj', headW: 0.36, headH: 0.12, tailL: 'led', tailW: 0.36, tailH: 0.1, grille: 'grille_honey', drl: true,
  rim: 'sport5', trim: 'intDark', seat: 'seat', mirrors: true, wipers: 2,
};

const STY = {
  hatch: { hood: 0.95, screen: 0.62, deckLen: 0.12, rglass: 0.34, nose: 0.5, cowl: 0.62, deck: 0.66, tail: 0.62, tum: 0.14, cF: 0.3, cR: 0.2, kR: 0.35, rear: 'hatch', dF: [0.02, 1.0], dR: 0.82, quarter: true, tintRear: true, rim: 'sport5' },
  sedan: { hood: 1.4, screen: 0.72, deckLen: 0.78, rglass: 0.56, nose: 0.46, cowl: 0.6, deck: 0.65, tail: 0.6, tum: 0.16, cF: 0.34, cR: 0.3, dF: [0.04, 1.06], dR: 0.86, rim: 'turbine' },
  wagon: { hood: 1.38, screen: 0.7, deckLen: 0.1, rglass: 0.28, nose: 0.46, cowl: 0.6, deck: 0.62, tail: 0.6, tum: 0.13, cF: 0.34, cR: 0.18, kR: 0.4, rear: 'hatch', dF: [0.04, 1.06], dR: 0.84, quarter: true, tintRear: true, roofDrop: 0.03, rim: 'mesh' },
  kei: { hood: 0.5, screen: 0.62, deckLen: 0.06, rglass: 0.14, nose: 0.42, cowl: 0.5, deck: 0.5, tail: 0.48, tum: 0.08, hoodIn: 0.07, crown: 0.03, shoulder: 0.08, cF: 0.28, cR: 0.12, kR: 0.4, bumpF: 0.22, bumpR: 0.16, rear: 'hatch', dF: [-0.1, 0.95], dR: 0.75, slide: 'both', quarter: true, head: 'round', headH: 0.17, tailL: 'classic', tailW: 0.14, tailH: 0.28, grille: 'grille_slat', fRound: 0.15, rim: 'hubcap', roofTone: TONE.P2, coneLen: 9 },
  coupe: { hood: 1.45, screen: 0.74, deckLen: 0.55, rglass: 0.78, nose: 0.36, cowl: 0.6, deck: 0.74, tail: 0.72, tum: 0.2, crown: 0.03, flare: 0.03, cF: 0.4, cR: 0.3, rear: 'hatch', dF: [0.05, 1.2], dR: 0, quarter: true, tintRear: true, headW: 0.42, headH: 0.09, tailW: 0.42, tailH: 0.07, rim: 'sport5', caliper: 'caliper', twinExhaust: true, spoiler: true },
  supercar: { hood: 1.25, screen: 0.85, deckLen: 0.76, rglass: 0.9, nose: 0.36, cowl: 0.62, deck: 0.74, tail: 0.72, noseDrop: 0.02, tum: 0.27, crown: 0.03, hoodCrown: 0.02, flare: 0.05, cF: 0.5, kF: 0.55, cR: 0.35, shoulder: 0.07, rear: 'boot', dF: [0.0, 1.2], dR: 0, quarter: false, headW: 0.4, headH: 0.07, tailL: 'led', tailW: 0.5, tailH: 0.05, grille: 'grille_honey', rim: 'turbine', caliper: 'caliperY', twinExhaust: true, exhaustX: -0.2, wing: true, scissor: true },
  muscle: { hood: 1.75, screen: 0.72, deckLen: 0.62, rglass: 0.62, nose: 0.56, cowl: 0.62, deck: 0.68, tail: 0.66, tum: 0.2, crown: 0.03, flare: 0.025, cF: 0.25, kF: 0.5, cR: 0.2, shoulder: 0.08, dF: [0.06, 1.3], dR: 0, quarter: true, head: 'twin', headH: 0.15, tailL: 'classic', tailW: 0.5, tailH: 0.1, grille: 'grille_slat', bumpTone: TONE.CHROME, stripe: true, rim: 'deep', twinExhaust: true, drl: false },
  suv: { hood: 1.25, screen: 0.7, deckLen: 0.1, rglass: 0.4, nose: 0.55, cowl: 0.6, deck: 0.6, tail: 0.58, tum: 0.13, crown: 0.035, flare: 0.03, cF: 0.32, cR: 0.2, kR: 0.35, rear: 'hatch', dF: [0.04, 1.05], dR: 0.9, quarter: true, tintRear: true, lowTone: TONE.BLACK, flareTone: TONE.BLACK, bumpTone: TONE.BLACK, headW: 0.42, rim: 'turbine', roofRails: true, sill: 0.3 },
  offroad: { hood: 1.2, screen: 0.25, deckLen: 0.05, rglass: 0.08, nose: 0.6, cowl: 0.6, deck: 0.6, tail: 0.58, tum: 0.07, hoodIn: 0.06, crown: 0.02, hoodCrown: 0.015, flare: 0.06, flareTone: TONE.BLACK, cF: 0.12, kF: 0.5, cR: 0.1, kR: 0.5, shoulder: 0.06, beltIn: 0.02, bulge: 0, fRound: 0.06, rRound: 0.05, bumpF: 0.12, bumpR: 0.1, bumpTone: TONE.BLACK, rear: 'hatch', dF: [0.03, 0.95], dR: 0.8, quarter: true, head: 'round', headH: 0.19, tailL: 'classic', tailW: 0.12, tailH: 0.26, grille: 'grille_slat', rim: 'offroad', tread: 'knobby', sill: 0.42, drl: false },
  van: { hood: 0.2, screen: 0.75, deckLen: 0, rglass: 0.06, nose: 0.5, cowl: 0.52, deck: 0.52, tail: 0.52, noseDrop: 0, tum: 0.06, hoodIn: 0.05, crown: 0.03, shoulder: 0.07, cF: 0.22, kF: 0.45, cR: 0.06, kR: 0.4, bumpF: 0.2, bumpR: 0.15, bumpTone: TONE.BLACK, fRound: 0.18, rear: 'hatch', dF: [-0.2, 0.95], dR: 0.95, slide: 'left', quarter: true, tintRear: true, head: 'square', headW: 0.3, headH: 0.16, tailL: 'classic', tailW: 0.12, tailH: 0.34, grille: 'grille_slat', rim: 'steel', mirrorTone: TONE.BLACK, sill: 0.26, cargoBay: true },
  minivan: { hood: 0.95, screen: 0.85, deckLen: 0.05, rglass: 0.25, nose: 0.45, cowl: 0.55, deck: 0.55, tail: 0.53, tum: 0.1, crown: 0.035, cF: 0.34, cR: 0.15, kR: 0.4, rear: 'hatch', dF: [0.02, 0.95], dR: 0.9, slide: 'both', quarter: true, tintRear: true, headW: 0.4, rim: 'turbine', cargoBay: true },
  taxi: { hood: 1.35, screen: 0.6, deckLen: 0.8, rglass: 0.45, nose: 0.52, cowl: 0.6, deck: 0.64, tail: 0.62, tum: 0.1, crown: 0.025, cF: 0.18, kF: 0.5, cR: 0.15, kR: 0.5, shoulder: 0.06, bulge: 0, fRound: 0.12, rRound: 0.1, dF: [0.04, 1.0], dR: 0.85, head: 'square', headW: 0.32, headH: 0.13, tailL: 'classic', tailW: 0.3, tailH: 0.12, grille: 'grille_slat', bandTone: TONE.P3, rim: 'hubcap', trim: 'intBeige', seat: 'intGrey', drl: false },
  limo: { hood: 1.5, screen: 0.75, deckLen: 0.85, rglass: 0.55, nose: 0.46, cowl: 0.6, deck: 0.65, tail: 0.6, tum: 0.15, cF: 0.34, cR: 0.3, rim: 'turbine', seat: 'leather', trim: 'intBeige', tintRear: true },
  ambulance: { hood: 0.55, screen: 0.75, deckLen: 0, rglass: 0.05, nose: 0.38, cowl: 0.42, deck: 0.42, tail: 0.42, noseDrop: 0.02, tum: 0.05, hoodIn: 0.06, crown: 0.04, shoulder: 0.08, cF: 0.25, kF: 0.45, cR: 0.06, kR: 0.4, bumpF: 0.22, bumpR: 0.15, fRound: 0.2, rear: 'hatch', dF: [0.0, 0.95], dR: 1.0, slide: 'left', quarter: true, tintRear: true, winGap: 0.45, head: 'proj', headW: 0.34, headH: 0.13, tailL: 'classic', tailW: 0.12, tailH: 0.4, grille: 'grille_slat', rim: 'steel', bandTone: TONE.P2, sill: 0.3, cargoBay: true },
};

/** passenger car, van, minivan, SUV, taxi, police … */
function passenger(k, def, name, over) {
  const st = Object.assign({}, BASE, STY[name], over || {});
  k.plate = plateStyle(def);
  const B = carBody(k, def, st);
  carFront(k, B);
  carRear(k, B);
  cabin(k, B);
  carDoorDetails(k, B);
  bays(k, B);
  addWheels(k, def, st);
  bodyColliders(k, B);
  k.enginePos = st.midEngine ? [0, B.deck - 0.2, B.zR + 1.2] : [0, B.nose - 0.1, B.zF - st.hood * 0.45];
  if (st.roofRails) roofRails(k, B, { bars: name === 'offroad' });
  if (st.spoiler) {
    const z = B.zR + 0.08;
    const y = B.belt(z) + 0.012;
    k.prism('paint', [[z - 0.06, y], [z + 0.2, y], [z + 0.24, y + 0.015], [z - 0.04, y + 0.05]], B.plan(z) * 1.6, { tone: TONE.P1, bone: B.bootKind === 'hatch' ? 'hatch' : B.bootKind === 'boot' ? 'boot' : undefined });
  }
  if (st.wing) {
    const z = B.zR + 0.22;
    const y = B.belt(z);
    for (const s of [1, -1]) k.box('detail', 0.03, 0.16, 0.14, { at: [s * 0.55, y + 0.08, z], sw: 'satin', bone: 'boot', minor: true });
    lbox(k, 'paint', B.hw * 1.8, 0.03, 0.3, 0.012, { at: [0, y + 0.17, z - 0.02], rot: [-0.08, 0, 0], tone: TONE.GLOSS, bone: 'boot' });
  }
  return { B, st };
}

// ---- passenger-car builders --------------------------------------------------------------------

function buildHatch(k, def) {
  passenger(k, def, 'hatch');
}

function buildSedan(k, def) {
  passenger(k, def, 'sedan');
}

function buildWagon(k, def) {
  passenger(k, def, 'wagon', { roofRails: true });
}

function buildKei(k, def) {
  const { B } = passenger(k, def, 'kei');
  // chrome-ish bumper accents and a round face
  k.box('detail', B.hw * 1.5, 0.03, 0.03, { at: [0, B.sill(B.zF) + 0.2, B.zF + 0.01], sw: 'chromeDark', minor: true });
}

function buildCoupe(k, def) {
  passenger(k, def, 'coupe');
}

function buildSupercar(k, def) {
  const { B } = passenger(k, def, 'supercar', { midEngine: true });
  // side intakes ahead of the rear arches, engine louvres
  const a = B.arches[B.arches.length - 1];
  if (a) {
    const z = a.z + a.R + 0.32;
    sideDecal(k, 'vent', B.plan(z) + 0.012, B.beltMid - 0.17, z, 0.42, 0.16);
  }
  k.quad('detail', 0.6, 0.35, { at: [0, B.deck + 0.025, B.zR1 - 0.25], rot: [-HALF, 0, 0], rect: 'vent', bone: 'boot', minor: true });
}

function buildMuscle(k, def) {
  const { B } = passenger(k, def, 'muscle');
  // bonnet scoop
  lbox(k, 'paint', 0.5, 0.07, 0.6, 0.03, { at: [0, B.belt(B.zW0 + 0.8) + 0.04, B.zW0 + 0.75], tone: TONE.P2, bone: 'bonnet' });
  k.quad('detail', 0.4, 0.05, { at: [0, B.belt(B.zW0 + 0.8) + 0.045, B.zW0 + 1.051], rect: 'vent', bone: 'bonnet', minor: true });
}

function buildSuv(k, def) {
  const { B } = passenger(k, def, 'suv');
  spareWheelless(k, B);
}

function spareWheelless(k, B) {
  // skid plate under the front bumper
  k.box('detail', B.hw * 1.1, 0.03, 0.4, { at: [0, B.sill(B.zF) + 0.02, B.zF - 0.25], sw: 'aluDark', bone: 'bumperFront', minor: true });
}

function buildOffroad(k, def) {
  const { B } = passenger(k, def, 'offroad', { roofRails: true });
  const zr = B.zR;
  const r = def.axles[1].r * 0.95;
  spareWheel(k, 0, B.sill(zr) + r + 0.18, zr - 0.13, r, def.axles[1].w, 'offroad');
  // bull bar
  const zf = B.zF + 0.14;
  const y0 = B.sill(B.zF) + 0.05;
  for (const s of [1, -1]) k.tube('detail', [[s * 0.5, y0, zf - 0.12], [s * 0.5, y0, zf], [s * 0.42, y0 + 0.55, zf], [s * 0.36, y0 + 0.6, zf - 0.1]], 0.03, { sw: 'black', seg: 6, minor: true });
  k.tube('detail', [[0.5, y0 + 0.25, zf], [-0.5, y0 + 0.25, zf]], 0.03, { sw: 'black', seg: 6 });
  k.tube('detail', [[0.44, y0 + 0.5, zf], [-0.44, y0 + 0.5, zf]], 0.03, { sw: 'black', seg: 6, minor: true });
  // snorkel (right front: driver side)
  const zs = B.zW0 - 0.05;
  const xs = -(B.plan(zs) + 0.05);
  k.tube('detail', [[xs, B.beltMid - 0.25, zs + 0.3], [xs, B.beltMid, zs + 0.3], [xs + 0.02, B.roof - 0.05, zs - 0.15]], 0.045, { sw: 'black', seg: 6, minor: true });
  // side steps
  for (const s of [1, -1]) k.box('detail', 0.12, 0.04, 1.5, { at: [s * (B.hw - 0.02), B.yS - 0.04, 0.2], sw: 'aluDark', minor: true });
  // auxiliary roof lamps
  for (const x of [-0.3, 0, 0.3]) k.quad('light', 0.12, 0.08, { at: [x, B.roof + 0.12, B.zW1 - 0.05], rect: 'head_round', lid: LID.HIGH, col: COL.work, minor: true });
}

function buildVan(k, def) {
  const { B } = passenger(k, def, 'van');
  // roof gutter strips
  k.box('detail', 0.05, 0.03, B.zW1 - B.zR - 0.2, { at: [B.wt(0) - 0.05, B.roof + 0.01, (B.zW1 + B.zR) / 2 - 0.05], sw: 'black', mirror: true, minor: true });
}

function buildMinivan(k, def) {
  passenger(k, def, 'minivan', { roofRails: true });
}

function buildTaxi(k, def) {
  const { B } = passenger(k, def, 'taxi');
  // roof sign 「ムゲン交通」 (SIGN channel, lit with the lamps)
  const z = (B.zW1 + B.zR0) / 2 + 0.05;
  const y = B.roof + B.st.crown;
  k.box('detail', 0.3, 0.03, 0.18, { at: [0, y + 0.015, z], sw: 'black' });
  lbox(k, 'light', 0.42, 0.15, 0.2, 0.03, { at: [0, y + 0.105, z], lid: LID.SIGN, col: COL.sign });
  k.quad('light', 0.38, 0.13, { at: [0, y + 0.105, z + 0.101], rect: 'taxi_sign', lid: LID.SIGN, col: COL.sign, minor: true });
  k.quad('light', 0.38, 0.13, { at: [0, y + 0.105, z - 0.101], rot: [0, PI, 0], rect: 'taxi_sign', lid: LID.SIGN, col: COL.sign, minor: true });
  k.halo([0, y + 0.1, z + 0.12], 0.8, COL.sign, 0.3, LID.SIGN, 0);
  // door lettering (front doors)
  const dr = B.doors[0];
  const zd = (dr.z0 + dr.z1) / 2;
  sideDecal(k, 't_taxi', B.plan(zd) + 0.02, B.belt(zd) - 0.17, zd, 0.62, 0.11, { boneL: 'doorFL', boneR: 'doorFR' });
  const dr2 = B.doors[1];
  if (dr2) {
    const z2 = (dr2.z0 + dr2.z1) / 2;
    sideDecal(k, 't_num', B.plan(z2) + 0.02, B.belt(z2) - 0.17, z2, 0.12, 0.12, { boneL: 'door' + dr2.n + 'L', boneR: 'door' + dr2.n + 'R' });
  }
  // fender mirrors (classic taxi look)
  for (const s of [1, -1]) {
    const zm = B.zF - 0.45;
    k.box('detail', 0.02, 0.12, 0.02, { at: [s * (B.plan(zm) - 0.12), B.belt(zm) + 0.06, zm], sw: 'black', minor: true });
    k.box('detail', 0.08, 0.06, 0.04, { at: [s * (B.plan(zm) - 0.12), B.belt(zm) + 0.13, zm], sw: 'black', minor: true });
  }
}

function policeLivery(B) {
  return { baseTone: TONE.P2, doorTone: TONE.P1, upTone: TONE.P1, bumpTone: TONE.P2, mirrorTone: TONE.P2, roofTone: TONE.P1 };
}

function buildPolice(k, def, suv) {
  const name = suv ? 'suv' : 'sedan';
  const over = Object.assign(policeLivery(), suv ? { lowTone: TONE.P2, flareTone: TONE.P2, roofRails: false } : {}, { rim: 'steel', grille: 'grille_mesh' });
  const { B } = passenger(k, def, name, over);
  const zb = (B.zW1 + (B.hasRG ? B.zR0 : B.zR)) / 2 + 0.1;
  lightBar(k, B.roof + B.st.crown, zb, Math.min(1.25, B.wt(zb) * 2 - 0.05), { sign: 't_110' });
  // lettering 「無限県警」 on the front doors, POLICE on the rear doors
  const dr = B.doors[0];
  const zd = (dr.z0 + dr.z1) / 2;
  sideDecal(k, 't_police_k', B.plan(zd) + 0.022, B.belt(zd) - 0.16, zd, 0.66, 0.16, { boneL: 'doorFL', boneR: 'doorFR' });
  const dr2 = B.doors[1];
  if (dr2) {
    const z2 = (dr2.z0 + dr2.z1) / 2;
    sideDecal(k, 't_police_en', B.plan(z2) + 0.022, B.belt(z2) - 0.15, z2, 0.5, 0.09, { boneL: 'door' + dr2.n + 'L', boneR: 'door' + dr2.n + 'R' });
  }
  // push bumper + front red lamps in the grille
  const zf = B.zF + 0.08;
  const y0 = B.sill(B.zF) + 0.12;
  k.box('detail', 0.9, 0.05, 0.05, { at: [0, y0 + 0.22, zf], sw: 'black', minor: true });
  for (const s of [1, -1]) {
    k.box('detail', 0.05, 0.32, 0.05, { at: [s * 0.42, y0 + 0.13, zf], sw: 'black', minor: true });
    k.quad('light', 0.12, 0.05, { at: [s * 0.2, y0 + 0.3, B.zF + 0.012], lid: s > 0 ? LID.SIREN_A : LID.SIREN_B, col: COL.red, minor: true });
  }
}

function buildLimo(k, def) {
  const L = def.dims.length;
  const zF = L / 2;
  const zW0 = zF - 1.5;
  const fd = { n: 'F', z0: zW0 + 0.04 - 1.06, z1: zW0 + 0.04, kind: 'hinge' };
  const rz = def.axles[1].z;
  const rd = { n: 'R', z0: rz + 0.45, z1: rz + 0.45 + 0.95, kind: 'hinge', tint: true };
  const wins = [
    { z0: fd.z0 + 0.04, z1: fd.z1, bone: 'doorFL', pane: 'sideF' },
    { z0: rd.z1 + 0.04, z1: fd.z0 - 0.04, bone: 'body', pane: 'sideM', tint: true },
    { z0: rd.z0 + 0.05, z1: rd.z1 - 0.04, bone: 'doorRL', pane: 'sideR', tint: true },
  ];
  const { B } = passenger(k, def, 'limo', { doorList: [fd, rd], winList: wins, pillarList: [fd.z0, rd.z1] });
  // partition between driver and passengers
  k.box('detail', B.hw * 1.7, 0.5, 0.05, { at: [0, B.beltMid + 0.05, fd.z0 - 0.3], sw: 'intDark', minor: true });
  k.box('detail', 0.6, 0.4, 0.4, { at: [0, B.yS + 0.35, -0.05], sw: 'wood', minor: true });
}

function buildAmbulance(k, def) {
  const { B } = passenger(k, def, 'ambulance', { roofRails: false });
  const y = B.roof + B.st.crown;
  lightBar(k, y, B.zW1 - 0.25, 1.3, { colA: COL.red, colB: COL.red });
  // rear corner lamps
  for (const s of [1, -1]) {
    lbox(k, 'light', 0.12, 0.12, 0.12, 0.03, { at: [s * (B.hw - 0.12), y - 0.02, B.zR + 0.1], lid: s > 0 ? LID.SIREN_A : LID.SIREN_B, col: COL.red, minor: true });
  }
  // lettering
  const zl = (B.zR + B.doors[1].z0) / 2 + 0.2;
  sideDecal(k, 't_amb', B.hw + 0.014, B.beltMid + 0.32, zl, 0.95, 0.24);
  sideDecal(k, 't_amb_sub', B.hw + 0.014, B.beltMid - 0.35, zl, 0.95, 0.16);
  k.quad('detail', 0.9, 0.22, { at: [0, B.belt(B.zR) + 0.55, B.zR - 0.012], rot: [0, PI, 0], rect: 't_amb', minor: true });
  k.quad('detail', 0.6, 0.16, { at: [0, B.roof - 0.18, B.zW1 + 0.02], rot: [-0.25, 0, 0], rect: 't_amb', minor: true });
}

// =================================================================================================
// Trucks: cab + body
// =================================================================================================

const CAB = {
  hood: 0.08, screen: 0.22, deckLen: 0, rglass: 0, noseDrop: 0, crown: 0.05, hoodCrown: 0.02, tum: 0.1, hoodIn: 0.06,
  shoulder: 0.12, beltIn: 0.02, bulge: 0.008, cF: 0.2, kF: 0.5, cR: 0.05, kR: 0.3, bumpF: 0, bumpR: 0, liftF: 0, liftR: 0,
  fRound: 0.12, fRoundB: 0.02, rear: 'none', dR: 0, quarter: false, winGap: 0.22, head: 'square', headW: 0.3, headH: 0.15,
  grille: 'grille_truck', drl: false, mirrors: 'truck', wipers: 2, exhaust: false, intake: false, badge: true, trim: 'intGrey', seat: 'seat',
  rim: 'truck', tread: 'truck', bonnet: false, thirdBrake: false, steerHigh: true,
};

/** cab-over truck cab (zF … zR = cab back), front bumper, steps, chassis rails; returns B */
function truckCab(k, def, o) {
  const d = def.dims;
  const st = Object.assign({}, BASE, CAB, o);
  if (st.zF === undefined) st.zF = d.length / 2;
  k.plate = plateStyle(def);
  k.bone('bumperFront', 'body', [0, st.sill, st.zF - 0.1]);
  const B = carBody(k, def, st);
  const zF = B.zF;
  // bumper
  const by = B.yS + 0.04;
  lbox(k, 'paint', B.hw * 2 + 0.04, 0.3, 0.22, 0.04, { at: [0, by, zF - 0.03], tone: st.bumperTone !== undefined ? st.bumperTone : TONE.BLACK, bone: 'bumperFront' });
  lamp(k, 'head_' + (st.headStyle || 'square'), B.hw - 0.3, by + 0.02, zF + 0.08, st.headW, 0.13, LID.HEAD, COL.head, { bone: 'bumperFront' });
  lamp(k, 'ind', B.hw - 0.08, by + 0.02, zF + 0.08, 0.1, 0.1, LID.IND_L, COL.ind, { bone: 'bumperFront', noBezel: true });
  k.headlightPos.push([B.hw - 0.3, by + 0.02, zF + 0.1], [-(B.hw - 0.3), by + 0.02, zF + 0.1]);
  headGlow(k, B.hw - 0.3, by + 0.02, zF + 0.08, 14);
  k.glowPool([0, 0.05, zF + 7.6], B.hw * 4.6, 15, COL.head, HEAD_POOL, LID.HEAD, 0.16);
  plate(k, 0, by, zF + 0.08, false, 'bumperFront');
  // grille panel + badge on the cab face
  const gy = (B.yS + B.cowl) / 2 + 0.1;
  k.quad('detail', B.hw * 1.3, Math.min(0.5, B.cowl - B.yS - 0.45), { at: [0, gy, zF + 0.006], rect: st.grille, col1: 0x111214 });
  if (st.badge) k.quad('detail', 0.16, 0.08, { at: [0, B.cowl - 0.1, zF + 0.008], rect: 'badge', minor: true });
  // steps under the doors
  const dr = B.doors[0];
  if (dr) {
    // behind the front wheel when the door sits over it (cab-over kei trucks)
    const a0 = def.axles[0];
    let zs = (dr.z0 + dr.z1) / 2;
    if (Math.abs(zs - a0.z) < a0.r + 0.25) zs = a0.z - a0.r - 0.2;
    for (const yy of [B.yS - 0.18, B.yS - 0.42]) {
      if (yy > 0.14) k.box('detail', 0.18, 0.04, 0.4, { at: [B.hw - 0.12, yy, zs], sw: 'aluDark', mirror: true, minor: yy < B.yS - 0.3 });
    }
  }
  // cab interior
  cabin(k, B);
  carDoorDetails(k, B);
  // chassis rails to the back of the vehicle
  const zEnd = -d.length / 2 + 0.25;
  const ry = Math.max(0.55, def.axles[1].r + 0.12);
  k.box('detail', 0.14, 0.24, B.zR - zEnd + 0.5, { at: [0.48, ry, (B.zR + 0.5 + zEnd) / 2], sw: 'black', mirror: true });
  k.collider('box', [B.hw * 0.97, (B.roof - B.yS) / 2, (zF - B.zR) / 2], [0, (B.roof + B.yS) / 2, (zF + B.zR) / 2]);
  k.enginePos = [0, B.yS + 0.2, B.zR + 0.4];
  return B;
}

/** mudguards over the rear axles */
function mudguards(k, def, from) {
  for (let i = from !== undefined ? from : 1; i < def.axles.length; i++) {
    const a = def.axles[i];
    const x = a.track / 2;
    const w = a.dual ? a.w * 2.3 : a.w * 1.3;
    k.box('detail', w, 0.03, a.r * 2.2, { at: [x, a.r * 2 + 0.08, a.z], sw: 'black', mirror: true });
    k.box('detail', w, 0.36, 0.02, { at: [x, a.r * 0.6, a.z - a.r * 1.15], sw: 'rubber', mirror: true, minor: true });
  }
}

/** rear lamp bar + under-run bar at z (rear end of the vehicle) */
function truckRear(k, def, z, y, hw, o) {
  k.box('detail', hw * 2 - 0.2, 0.1, 0.08, { at: [0, y - 0.25, z + 0.06], sw: 'aluDark', minor: !!(o && o.noBar) });
  for (const s of [1, -1]) {
    lamp(k, 'tail_classic', s * (hw - 0.25), y, z, 0.3, 0.1, LID.TAIL, COL.tail, { single: true, bone: o && o.bone });
    k.quad('light', 0.1, 0.06, { at: [s * (hw - 0.47), y, z - 0.008], rot: [0, PI, 0], lid: LID.REVERSE, col: COL.rev, minor: true, bone: o && o.bone });
    k.quad('light', 0.1, 0.06, { at: [s * (hw - 0.06), y + 0.0, z - 0.008], rot: [0, PI, 0], lid: s > 0 ? LID.IND_L : LID.IND_R, col: COL.ind, bone: o && o.bone });
    tailGlow(k, s * (hw - 0.25), y, z);
    k.taillightPos.push([s * (hw - 0.25), y, z - 0.02]);
  }
  plate(k, 0, y - 0.05, z, true, o && o.bone);
  k.glowPool([0, 0.03, z - 1.4], hw * 2.4, 2.4, COL.tail, 0.12, LID.TAIL);
  k.glowPool([0, 0.03, z - 2.4], 2.4, 3.4, COL.rev, 0.14, LID.REVERSE);
}

/** van-style box body (paint), rounded edges, from z0 (rear) to z1 */
function cargoBox(k, x, y0, y1, z0, z1, o) {
  const opt = o || {};
  lbox(k, 'paint', x * 2, y1 - y0, z1 - z0, 0.04, { at: [0, (y0 + y1) / 2, (z0 + z1) / 2], tone: opt.tone !== undefined ? opt.tone : TONE.P2 });
  // top rail + bottom rail (aluminium)
  k.box('detail', x * 2 + 0.02, 0.05, z1 - z0 + 0.02, { at: [0, y0 + 0.02, (z0 + z1) / 2], sw: 'aluDark', minor: true });
  // marker lamps
  for (let i = 0; i < 3; i++) sideLamp(k, x + 0.006, y0 + 0.08, lerp(z0 + 0.3, z1 - 0.3, i / 2), 0.06, 0.03, LID.TAIL, COL.ind);
}

function buildBoxTruck(k, def) {
  const L = def.dims.length;
  const zF = L / 2;
  const B = truckCab(k, def, { zF, zR: zF - 1.75, H: 2.45, W: 2.08, sill: 0.62, nose: 0.53, cowl: 0.55, deck: 0.55, tail: 0.55, dF: [-0.3, 1.0] });
  const z1 = B.zR - 0.1;
  const z0 = -L / 2;
  const y0 = def.axles[1].r * 2 + 0.16;
  cargoBox(k, def.dims.width / 2, y0, def.dims.height, z0, z1);
  sideDecal(k, 't_delivery', def.dims.width / 2 + 0.006, (y0 + def.dims.height) / 2 + 0.1, (z0 + z1) / 2, 2.8, 1.05);
  // roll-up rear door
  k.bone('rollDoor', 'body', [0, y0, z0]);
  k.joint('rollDoor', 'rollDoor', 'raise', { len: def.dims.height - y0 - 0.25 });
  k.quad('detail', def.dims.width - 0.2, def.dims.height - y0 - 0.15, { at: [0, (y0 + def.dims.height) / 2 - 0.02, z0 - 0.006], rot: [0, PI, 0], rect: 'grille_slat', bone: 'rollDoor', col1: 0xbfc3c8 });
  mudguards(k, def);
  truckRear(k, def, z0, y0 - 0.12, def.dims.width / 2);
  addWheels(k, def, B.st);
  k.collider('box', [def.dims.width / 2, (def.dims.height - y0) / 2, (z1 - z0) / 2], [0, (def.dims.height + y0) / 2, (z0 + z1) / 2]);
  k.exhausts.push([-0.7, 0.4, B.zR - 0.2]);
}

function buildSemi(k, def) {
  const L = def.dims.length;
  const W = def.dims.width;
  const zF = L / 2;
  const B = truckCab(k, def, { zF, zR: zF - 2.4, H: 3.05, W: W - 0.02, sill: 0.82, nose: 0.5, cowl: 0.53, deck: 0.53, tail: 0.53, dF: [-0.35, 1.05], winGap: 0.45 });
  // roof deflector
  const zb = B.zR + 0.1;
  k.prism('paint', [[B.zW1 - 0.1, B.roof + 0.02], [zb, B.roof + 0.02], [zb, def.dims.height], [B.zW1 + 0.4 - 0.8, def.dims.height - 0.05]], W - 0.3, { tone: TONE.P1 });
  // sun visor + roof lamps
  k.box('detail', W - 0.2, 0.04, 0.3, { at: [0, B.roof - 0.05, B.zF - 0.05], rot: [0.2, 0, 0], sw: 'black' });
  for (let i = 0; i < 5; i++) k.quad('light', 0.07, 0.05, { at: [lerp(-0.6, 0.6, i / 4), B.roof - 0.02, B.zF + 0.07], lid: LID.TAIL, col: COL.amber, minor: true });
  // exhaust stacks behind the cab
  for (const s of [1, -1]) {
    k.cyl('detail', 0.07, 0.07, 2.2, { at: [s * (W / 2 - 0.25), 2.0, B.zR - 0.15], sw: 'chrome', seg: 10 });
    k.exhausts.push([s * (W / 2 - 0.25), 3.1, B.zR - 0.15]);
  }
  // fuel tanks + side skirts
  for (const s of [1, -1]) k.cyl('detail', 0.3, 0.3, 1.2, { at: [s * (W / 2 - 0.35), 0.72, B.zR - 0.75], axis: 'z', sw: 'alu', seg: 14 });
  // fifth wheel
  const a1 = def.axles[1];
  const a2 = def.axles[2];
  const zc = (a1.z + a2.z) / 2;
  k.cyl('detail', 0.55, 0.55, 0.08, { at: [0, a1.r * 2 + 0.22, zc + 0.1], sw: 'black', seg: 16 });
  k.box('detail', 1.0, 0.06, 1.6, { at: [0, a1.r * 2 + 0.16, zc], sw: 'black', minor: true });
  mudguards(k, def);
  truckRear(k, def, -L / 2, a1.r * 2 - 0.15, W / 2 - 0.1);
  addWheels(k, def, B.st);
  k.collider('box', [0.6, 0.3, (B.zR - (-L / 2)) / 2], [0, 0.85, (B.zR - L / 2) / 2]);
  k.enginePos = [0, 1.0, B.zR + 0.6];
}

function buildGarbage(k, def) {
  const L = def.dims.length;
  const W = def.dims.width;
  const H = def.dims.height;
  const zF = L / 2;
  const B = truckCab(k, def, { zF, zR: zF - 1.65, H: 2.4, W: W - 0.04, sill: 0.62, nose: 0.53, cowl: 0.55, deck: 0.55, tail: 0.55, dF: [-0.3, 1.0] });
  const z1 = B.zR - 0.1;
  const zh = -L / 2 + 0.85;
  const y0 = def.axles[1].r * 2 + 0.12;
  // compactor body: rounded, two-tone
  lbox(k, 'paint', W, H - y0, z1 - zh, 0.2, { at: [0, (H + y0) / 2, (z1 + zh) / 2], tone: TONE.P2 });
  k.box('detail', W + 0.02, 0.18, z1 - zh + 0.02, { at: [0, y0 + 0.4, (z1 + zh) / 2], sw: 'blue', minor: true });
  sideDecal(k, 't_garbage', W / 2 + 0.006, (H + y0) / 2 + 0.25, (z1 + zh) / 2, 2.2, 0.55);
  // rear hopper (lifts)
  k.bone('hopper', 'body', [0, H - 0.1, zh]);
  k.joint('hopper', 'hopper', 'lift', { dir: -1, max: 0.9 });
  k.prism('paint', [[zh, H - 0.08], [zh, y0 - 0.25], [-L / 2 + 0.15, y0 - 0.25], [-L / 2, y0 + 0.2], [-L / 2 + 0.05, H - 0.45], [zh - 0.3, H - 0.1]], W - 0.04, { tone: TONE.P2, bone: 'hopper' });
  k.quad('detail', W - 0.4, 0.5, { at: [0, y0 + 0.1, -L / 2 + 0.04], rot: [0.3, PI, 0], sw: 'satin', bone: 'hopper', minor: true });
  k.quad('detail', W - 0.3, 0.12, { at: [0, y0 + 0.85, -L / 2 + 0.03], rot: [0, PI, 0], rect: 'hazard', bone: 'hopper', minor: true });
  beacon(k, 0.6, B.roof + B.st.crown, B.zR + 0.3);
  beacon(k, -0.6, B.roof + B.st.crown, B.zR + 0.3);
  mudguards(k, def);
  truckRear(k, def, -L / 2, y0 + 0.2, W / 2, { bone: 'hopper', noBar: true });
  addWheels(k, def, B.st);
  k.collider('box', [W / 2, (H - y0) / 2, (z1 - (-L / 2)) / 2], [0, (H + y0) / 2, (z1 - L / 2) / 2]);
  k.exhausts.push([-0.7, 0.4, B.zR - 0.2]);
}

function buildTow(k, def) {
  const L = def.dims.length;
  const W = def.dims.width;
  const zF = L / 2;
  const B = truckCab(k, def, { zF, zR: zF - 1.7, H: 2.45, W: W - 0.04, sill: 0.62, nose: 0.53, cowl: 0.55, deck: 0.55, tail: 0.55, dF: [-0.3, 1.0] });
  const zb = B.zR - 0.1;
  const z0 = -L / 2 + 0.2;
  const y0 = def.axles[1].r * 2 + 0.12;
  // flat deck with tool boxes
  k.box('paint', W, 0.12, zb - z0, { at: [0, y0, (zb + z0) / 2], tone: TONE.P2 });
  for (const s of [1, -1]) {
    k.box('paint', 0.42, 0.5, 1.2, { at: [s * (W / 2 - 0.21), y0 + 0.31, zb - 0.65], tone: TONE.P1 });
    k.quad('detail', 1.1, 0.4, { at: [s * (W / 2 + 0.004), y0 + 0.31, zb - 0.65], rot: [0, s * HALF, 0], rect: 'grille_slat', minor: true, col1: 0x9da1a7 });
  }
  // boom (lift joint) with hook cable
  k.bone('boom', 'body', [0, y0 + 0.15, z0 + 1.6]);
  k.joint('boom', 'boom', 'lift', { dir: -1, max: 0.6 });
  k.prism('paint', [[z0 + 1.7, y0 + 0.06], [z0 + 1.5, y0 + 1.3], [z0 - 0.1, y0 + 1.75], [z0 - 0.25, y0 + 1.6], [z0 + 1.2, y0 + 0.06]], 0.24, { tone: TONE.P1, bone: 'boom' });
  k.box('detail', 0.02, 1.0, 0.02, { at: [0, y0 + 1.1, z0 - 0.2], sw: 'black', bone: 'boom', minor: true });
  k.box('detail', 0.12, 0.15, 0.06, { at: [0, y0 + 0.55, z0 - 0.2], sw: 'yellow', bone: 'boom' });
  // wheel lift
  k.box('detail', 1.6, 0.1, 0.25, { at: [0, 0.35, -L / 2 + 0.05], sw: 'black' });
  k.box('detail', 0.15, 0.12, 0.9, { at: [0, 0.42, -L / 2 + 0.45], sw: 'black', minor: true });
  // light bar (amber beacons) + lettering
  for (const x of [0.55, -0.55]) beacon(k, x, B.roof + B.st.crown, B.zR + 0.35);
  const dr = B.doors[0];
  sideDecal(k, 't_tow', B.hw + 0.016, B.cowl - 0.25, (dr.z0 + dr.z1) / 2, 0.85, 0.2, { boneL: 'doorFL', boneR: 'doorFR' });
  mudguards(k, def);
  truckRear(k, def, -L / 2 + 0.2, y0 - 0.1, W / 2 - 0.1);
  addWheels(k, def, B.st);
  k.collider('box', [W / 2, 0.35, (zb - z0) / 2], [0, y0 + 0.2, (zb + z0) / 2]);
  k.exhausts.push([-0.7, 0.4, B.zR - 0.2]);
}

function buildFireTruck(k, def) {
  const L = def.dims.length;
  const W = def.dims.width;
  const H = def.dims.height;
  const zF = L / 2;
  const B = truckCab(k, def, { zF, zR: zF - 2.5, H: 2.75, W: W - 0.03, sill: 0.72, nose: 0.5, cowl: 0.52, deck: 0.52, tail: 0.52, dF: [-0.3, 0.95], dR: 0.95, winGap: 0.28, bandTone: TONE.P2, bumperTone: TONE.CHROME });
  const zb = B.zR - 0.08;
  const z0 = -L / 2;
  const y0 = def.axles[1].r * 2 + 0.1;
  const yb = 2.55;
  // equipment body with shutter doors
  lbox(k, 'paint', W, yb - y0 + 0.25, zb - z0, 0.05, { at: [0, (yb + y0 - 0.25) / 2, (zb + z0) / 2], tone: TONE.P1 });
  for (const s of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      const zc = lerp(zb - 0.75, z0 + 0.75, i / 2);
      k.quad('detail', 1.1, yb - y0 - 0.25, { at: [s * (W / 2 + 0.004), (yb + y0) / 2, zc], rot: [0, s * HALF, 0], rect: 'grille_slat', minor: i === 1, col1: 0xc9cdd3 });
    }
  }
  sideDecal(k, 't_fire', B.hw + 0.016, B.cowl - 0.2, (B.doors[0].z0 + B.doors[0].z1) / 2, 0.9, 0.22, { boneL: 'doorFL', boneR: 'doorFR' });
  k.quad('detail', 1.4, 0.3, { at: [0, B.roof - 0.25, B.zF + 0.012], rect: 't_fire', minor: true });
  // turntable + ladder (yaw / lift / extend joints)
  const zt = z0 + 0.9;
  k.bone('turret', 'body', [0, yb, zt]);
  k.joint('turret', 'turret', 'yaw', { max: PI });
  k.cyl('detail', 0.55, 0.6, 0.25, { at: [0, yb + 0.12, zt], sw: 'aluDark', seg: 14, bone: 'turret' });
  k.bone('ladder', 'turret', [0, yb + 0.4, zt]);
  k.joint('ladder', 'ladder', 'lift', { max: 1.1 });
  const lz1 = zt;
  const lz0 = B.zF - 0.3;
  const ly = yb + 0.42;
  for (const s of [1, -1]) {
    k.box('detail', 0.06, 0.18, lz0 - lz1 + 0.6, { at: [s * 0.4, ly, (lz0 + lz1) / 2 - 0.3], sw: 'alu', bone: 'ladder' });
  }
  k.quad('detail', lz0 - lz1 + 0.5, 0.8, { at: [0, ly - 0.04, (lz0 + lz1) / 2 - 0.3], rot: [-HALF, 0, HALF], rect: 'ladder', bone: 'ladder', col1: 0xd3d6da });
  k.bone('ladderExt', 'ladder', [0, ly + 0.12, lz1]);
  k.joint('ladderExt', 'ladderExt', 'extend', { len: -4 });
  for (const s of [1, -1]) k.box('detail', 0.05, 0.12, lz0 - lz1, { at: [s * 0.3, ly + 0.12, (lz0 + lz1) / 2], sw: 'alu', bone: 'ladderExt', minor: true });
  k.box('detail', 0.9, 0.5, 0.6, { at: [0, ly + 0.05, lz1 - 0.6], sw: 'aluDark', bone: 'ladder', minor: true });
  // hose reels (cream hoses) on the rear
  for (const s of [1, -1]) k.cyl('detail', 0.28, 0.28, 0.25, { at: [s * 0.55, y0 + 0.55, z0 - 0.05], axis: 'x', sw: 'hose', seg: 12, minor: true });
  // light bar + flashing side lamps
  lightBar(k, B.roof + B.st.crown, B.zF - 0.45, 1.5);
  for (const s of [1, -1]) lbox(k, 'light', 0.08, 0.15, 0.15, 0.03, { at: [s * (W / 2 - 0.08), yb + 0.08, z0 + 0.1], lid: s > 0 ? LID.SIREN_A : LID.SIREN_B, col: COL.red, single: true, minor: true });
  mudguards(k, def);
  truckRear(k, def, z0, y0, W / 2 - 0.05);
  addWheels(k, def, B.st);
  k.collider('box', [W / 2, (yb - y0) / 2, (zb - z0) / 2], [0, (yb + y0) / 2, (zb + z0) / 2]);
  k.exhausts.push([-0.8, 0.45, B.zR - 0.2]);
}

function buildKeiTruck(k, def) {
  const L = def.dims.length;
  const W = def.dims.width;
  const zF = L / 2;
  const B = truckCab(k, def, {
    zF, zR: zF - 1.27, H: def.dims.height, W, sill: 0.36, nose: 0.5, cowl: 0.52, deck: 0.52, tail: 0.52, dF: [-0.1, 0.92], winGap: 0.06,
    crown: 0.035, tum: 0.08, cF: 0.16, head: 'round', headStyle: 'round', headW: 0.17, mirrors: true, rim: 'steel', tread: 'road', grille: 'grille_slat', badge: true, bumperTone: TONE.GLOSS,
  });
  // flat bed with drop sides
  const zb = B.zR - 0.06;
  const z0 = -L / 2;
  const y0 = def.axles[1].r * 2 + 0.1;
  const hs = 0.3;
  k.box('detail', W - 0.02, 0.06, zb - z0, { at: [0, y0, (zb + z0) / 2], sw: 'aluDark' });
  for (const s of [1, -1]) k.box('paint', 0.04, hs, zb - z0, { at: [s * (W / 2 - 0.02), y0 + hs / 2 + 0.03, (zb + z0) / 2], tone: TONE.P1 });
  k.box('paint', W - 0.02, hs + 0.25, 0.05, { at: [0, y0 + (hs + 0.25) / 2 + 0.03, zb], tone: TONE.P1 });
  // guard frame behind the cab
  k.tube('detail', [[W / 2 - 0.1, y0 + 0.3, zb + 0.02], [W / 2 - 0.1, B.roof + 0.05, zb + 0.02], [-(W / 2 - 0.1), B.roof + 0.05, zb + 0.02], [-(W / 2 - 0.1), y0 + 0.3, zb + 0.02]], 0.02, { sw: 'black', seg: 5, minor: true });
  k.bone('tailgate', 'body', [0, y0 + 0.03, z0 + 0.03]);
  k.joint('tailgate', 'tailgate', 'lift', { max: 1.55 });
  k.box('paint', W - 0.02, hs, 0.04, { at: [0, y0 + hs / 2 + 0.03, z0 + 0.02], tone: TONE.P1, bone: 'tailgate' });
  mudguards(k, def);
  truckRear(k, def, z0, y0 - 0.12, W / 2 - 0.05, { noBar: true });
  addWheels(k, def, B.st);
  k.collider('box', [W / 2, 0.22, (zb - z0) / 2], [0, y0 + 0.12, (zb + z0) / 2]);
  k.exhausts.push([-0.35, 0.22, z0 + 0.3]);
}

function buildPickup(k, def, monster) {
  const d = def.dims;
  const L = monster ? 4.7 : d.length;
  const W = monster ? 2.0 : d.width;
  const zF = L / 2;
  const cabBack = monster ? -0.25 : -0.55;
  const sill = monster ? 1.75 : 0.42;
  const H = monster ? d.height : d.height;
  const scale = monster ? (H - sill) / (1.82 - 0.42) : 1;
  const st = Object.assign({}, BASE, {
    zF, zR: cabBack, W, H, sill, hood: monster ? 1.35 : 1.45, screen: 0.6, deckLen: 0, rglass: 0.07,
    nose: monster ? (sill + 0.55) / H : 0.55, cowl: monster ? (sill + 0.65) / H : 0.6, deck: monster ? (sill + 0.65) / H : 0.6, tail: monster ? (sill + 0.65) / H : 0.6,
    tum: 0.12, crown: 0.03, flare: monster ? 0 : 0.05, flareTone: TONE.BLACK, cF: 0.3, cR: 0.05, kR: 0.3, bumpF: monster ? 0 : 0.18, bumpR: 0, bumpTone: TONE.BLACK,
    noArch: !!monster, rear: 'none', dF: [0.03, 1.0], dR: 0.75, liftR: 0, head: 'square', headW: 0.4, headH: 0.14, grille: 'grille_truck', rim: monster ? 'offroad' : 'offroad', tread: 'knobby', exhaust: false,
    lowTone: monster ? TONE.P2 : undefined, shoulder: 0.1 * scale,
  });
  k.plate = plateStyle(def);
  const B = carBody(k, def, st);
  carFront(k, B);
  cabin(k, B);
  carDoorDetails(k, B);
  // bed
  const zb = cabBack - 0.05;
  const z0 = -L / 2;
  const yb = monster ? sill + 0.1 : def.axles[1].r * 2 + 0.06;
  const yt = B.belt(cabBack);
  const ra = def.axles[1];
  const archR = ra.r * 1.12 + 0.03;
  // bed side outline (z, y) with the rear wheel arch cut out
  const side = [[z0, yt], [zb, yt], [zb, yb - 0.12]];
  if (!monster) {
    side.push([ra.z + archR, yb - 0.12]);
    for (let i = 0; i <= 8; i++) {
      const th = (PI * i) / 8;
      side.push([ra.z + archR * Math.cos(th), Math.max(yb - 0.12, ra.r + archR * Math.sin(th))]);
    }
    side.push([ra.z - archR, yb - 0.12]);
  }
  side.push([z0, yb - 0.12]);
  for (const s of [1, -1]) k.prism('paint', side, 0.06, { at: [s * (W / 2 - 0.03), 0, 0], tone: TONE.P1, bevel: 0.01 });
  k.box('detail', W - 0.12, 0.05, zb - z0 - 0.06, { at: [0, yb, (zb + z0) / 2], sw: 'black' });
  k.box('paint', W - 0.1, yt - yb, 0.05, { at: [0, (yt + yb) / 2, zb], tone: TONE.P1 });
  k.bone('tailgate', 'body', [0, yb - 0.1, z0 + 0.025]);
  k.joint('tailgate', 'tailgate', 'lift', { max: 1.55 });
  k.box('paint', W - 0.04, yt - yb + 0.1, 0.05, { at: [0, (yt + yb - 0.1) / 2, z0 + 0.025], tone: TONE.P1, bone: 'tailgate' });
  k.quad('detail', 0.5, 0.08, { at: [0, yt - 0.12, z0 - 0.002], rot: [0, PI, 0], rect: 'badge', bone: 'tailgate', minor: true });
  // rear lamps (vertical) + bumper
  for (const s of [1, -1]) {
    lamp(k, 'tail_classic', s * (W / 2 - 0.06), yt - 0.2, z0, 0.09, 0.32, LID.TAIL, COL.tail, { single: true, noBezel: true });
    k.quad('light', 0.07, 0.07, { at: [s * (W / 2 - 0.06), yt - 0.42, z0 - 0.008], rot: [0, PI, 0], lid: s > 0 ? LID.IND_L : LID.IND_R, col: COL.ind, minor: true });
    tailGlow(k, s * (W / 2 - 0.06), yt - 0.2, z0);
    k.taillightPos.push([s * (W / 2 - 0.06), yt - 0.2, z0 - 0.02]);
  }
  k.glowPool([0, 0.03, z0 - 1.3], 2.8, 2.2, COL.tail, 0.14, LID.TAIL);
  lbox(k, 'paint', W, 0.16, 0.18, 0.03, { at: [0, yb - 0.2, z0 - 0.06], tone: TONE.CHROME });
  plate(k, 0, yb - 0.08, z0 - 0.002, true, undefined);
  exhaust(k, -0.55, (monster ? sill : 0.35), z0 + 0.1, 0.04);
  k.collider('box', [W / 2, (yt - yb + 0.2) / 2, (zb - z0) / 2], [0, (yt + yb - 0.2) / 2, (zb + z0) / 2]);
  bodyColliders(k, B);
  if (monster) {
    // frame, suspension links, roll cage, big shocks
    k.box('detail', 0.14, 0.2, L + 0.4, { at: [0.5, 1.25, 0], sw: 'black', mirror: true });
    for (const a of def.axles) {
      k.cyl('detail', 0.13, 0.13, a.track - 0.3, { at: [0, a.r, a.z], axis: 'x', sw: 'darkAlloy', seg: 10 });
      k.box('detail', 0.25, 0.3, 0.3, { at: [0, a.r, a.z], sw: 'darkAlloy', minor: true });
      for (const s of [1, -1]) {
        k.tube('detail', [[s * 0.75, a.r + 0.1, a.z], [s * 0.6, 1.6, a.z - 0.15]], 0.06, { sw: 'red', seg: 6 });
        k.tube('detail', [[s * 0.75, a.r + 0.1, a.z + 0.2], [s * 0.6, 1.6, a.z + 0.45]], 0.06, { sw: 'yellow', seg: 6, minor: true });
      }
    }
    sideDecal(k, 'checker', W / 2 + 0.008, sill + 0.15, 0.4, 2.2, 0.16);
    k.quad('light', 0.9, 0.12, { at: [0, H + 0.08, B.zW1 - 0.05], rect: 'led', lid: LID.HIGH, col: COL.work, minor: true });
    k.box('detail', 1.0, 0.06, 0.08, { at: [0, H + 0.03, B.zW1 - 0.05], sw: 'black', minor: true });
  }
  addWheels(k, def, st);
  k.enginePos = [0, B.nose - 0.1, B.zF - st.hood * 0.45];
}

/** full-length shell vehicles: swat transporter, bus */
function buildSwat(k, def) {
  const H = def.dims.height;
  const L = def.dims.length;
  const zF = L / 2;
  const fd = { n: 'F', z0: zF - 0.95 - 1.0, z1: zF - 0.95, kind: 'hinge' };
  const sd = { n: 'S', z0: -0.35, z1: 0.65, kind: 'slide', leftOnly: true, noWin: true };
  const wins = [{ z0: fd.z0 + 0.04, z1: fd.z1, bone: 'doorFL', pane: 'sideF' }];
  for (const z of [-2.4, -1.3, 1.1]) wins.push({ z0: z, z1: z + 0.6, bone: 'body', pane: 'sideW' + z, tint: true });
  const { B } = passenger(k, def, 'van', {
    hood: 0.95, screen: 0.45, deckLen: 0, rglass: 0.05, nose: 0.42, cowl: 0.44, deck: 0.44, tail: 0.44, tum: 0.06, crown: 0.05, winGap: 0.55,
    cF: 0.3, cR: 0.08, sill: 0.62, bumpF: 0.25, bumpR: 0.18, bumpTone: TONE.BLACK, lowTone: TONE.P2, bandTone: TONE.P3, rear: 'none',
    doorList: [fd, sd], winList: wins, pillarList: [], head: 'square', headW: 0.34, headH: 0.16, rim: 'steel', tread: 'truck', mirrors: 'truck', exhaust: true, quarter: false, slide: false,
  });
  // wire grilles over the side windows, roof rails, light bar, lettering
  for (const w of wins.slice(1)) sideDecal(k, 'grille_mesh', B.plan(w.z0 + 0.3) - 0.06, B.belt(0) + 0.2, w.z0 + 0.3, 0.62, 0.42);
  k.quad('detail', 1.6, 0.5, { at: [0, B.cowl + 0.25, B.zW0 - 0.08], rot: [-0.5, 0, 0], rect: 'grille_mesh', minor: true });
  lightBar(k, B.roof + B.st.crown, B.zW1 - 0.4, 1.4, { sign: 't_110' });
  roofRails(k, B, { sw: 'black' });
  sideDecal(k, 't_swat', B.hw + 0.016, B.beltMid - 0.12, -1.0, 1.3, 0.32);
  sideDecal(k, 't_swat_sub', B.hw + 0.016, B.beltMid - 0.45, -1.0, 1.3, 0.22);
  // rear barn doors (two hinged halves), carrying the body's livery bands
  const sc = B.at(B.zR + 0.04);
  const xw = B.plan(B.zR + 0.03) - 0.03;
  const yb = [sc[0][1] + 0.04, sc[5][1], sc[6][1], H - 0.35];
  const tones = [TONE.P2, TONE.P3, TONE.P1];
  for (const s of [1, -1]) {
    const name = 'doorB' + (s > 0 ? 'L' : 'R');
    k.bone(name, 'body', [s * xw, B.yS + 1.0, B.zR - 0.01]);
    k.joint(name, name, 'hinge', { side: s > 0 ? 'left' : 'right', max: 1.6, door: true });
    for (let i = 0; i < 3; i++) {
      k.box('paint', xw - 0.015, yb[i + 1] - yb[i], 0.04, { at: [s * (xw / 2 + 0.005), (yb[i] + yb[i + 1]) / 2, B.zR - 0.025], tone: tones[i], bone: name });
    }
    k.quad('detail', 0.4, 0.3, { at: [s * (xw / 2), H - 0.75, B.zR - 0.047], rot: [0, PI, 0], rect: 'grille_mesh', bone: name, minor: true });
    k.box('detail', 0.03, 0.18, 0.03, { at: [s * 0.08, yb[2] + 0.1, B.zR - 0.055], sw: 'satin', bone: name, minor: true });
  }
}

function buildBus(k, def) {
  const L = def.dims.length;
  const W = def.dims.width;
  const H = def.dims.height;
  const zF = L / 2;
  const zR = -L / 2;
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  // boarding doors on the left (kerb) side: glass panels on their own bones
  const doors = [
    { n: 'F', z0: a0.z + a0.r * 1.2 + 0.12, z1: a0.z + a0.r * 1.2 + 1.12 },
    { n: 'M', z0: a1.z + a1.r * 1.2 + 0.7, z1: a1.z + a1.r * 1.2 + 1.9 },
  ];
  const pre = [];
  for (const dr of doors) {
    const name = 'door' + dr.n + 'L';
    k.bone(name, 'body', [W / 2 - 0.03, 1.4, (dr.z0 + dr.z1) / 2]);
    k.joint(name, name, 'slide', { side: 'left', door: true, seat: -1, len: (dr.z1 - dr.z0) * 0.45 });
    pre.push({ side: 1, z0: dr.z0, z1: dr.z1, c0: 3.5, c1: 9, slot: 'glass', pane: 'door' + dr.n, zone: 'left', glassSw: 'glassClear', bone: name });
    pre.push({ side: 1, z0: dr.z0, z1: dr.z1, c0: 9, c1: 10, tone: TONE.P1, bone: name, lines: 'zlo zhi' });
  }
  // window bays along both sides
  const wins = [];
  const pillars = [];
  const z0w = zR + 0.35;
  const z1w = zF - 0.42;
  const n = Math.max(4, Math.round((z1w - z0w) / 1.15));
  for (let i = 0; i < n; i++) {
    const a = lerp(z0w, z1w, i / n);
    const b = lerp(z0w, z1w, (i + 1) / n);
    wins.push({ z0: a + 0.045, z1: b - 0.045, bone: 'body', pane: 'win' + i, tint: i < n - 2 });
    if (i > 0) pillars.push(a);
  }
  const st = Object.assign({}, BASE, {
    hood: 0.06, screen: 0.26, deckLen: 0, rglass: 0.1, nose: 0.33, cowl: 0.34, deck: 0.62, tail: 0.34, noseDrop: 0, tum: 0.06, hoodIn: 0.05,
    crown: 0.06, hoodCrown: 0.02, shoulder: 0.12, beltIn: 0.015, bulge: 0, cF: 0.25, kF: 0.6, cR: 0.25, kR: 0.6, bumpF: 0.25, bumpR: 0.25, bumpTone: TONE.P3,
    liftF: 0.02, liftR: 0.05, fRound: 0.16, rRound: 0.12, winGap: 0.42, rear: 'none', sill: 0.32, lowTone: TONE.P2, bandTone: TONE.P3,
    preRules: pre, doorList: [], winList: wins, pillarList: pillars, head: 'square', headW: 0.3, headH: 0.13, headY: 0.68, tailL: 'classic', tailW: 0.14, tailH: 0.4,
    grille: 'grille_mesh', grilleBot: 0.5, drl: false, rim: 'truck', tread: 'truck', mirrors: false, wipers: 2, exhaust: false, steerHigh: true, trim: 'intGrey', seat: 'blue',
    intake: false, badge: false, plateDy: 0.05, cargoBay: true, thirdBrake: false, tailY: 1.3,
  });
  k.plate = 2;
  const B = carBody(k, def, st);
  carFront(k, B);
  carRear(k, B);
  cabin(k, B);
  addWheels(k, def, st);
  bodyColliders(k, B);
  // destination displays (SIGN channel): front, left side, rear
  const ys = H - 0.3;
  const zs = B.zW0 - ((ys - B.cowl) / (B.roof - B.cowl)) * (B.zW0 - B.zW1) - 0.04;
  k.box('detail', W - 0.5, 0.3, 0.06, { at: [0, ys, zs - 0.03], sw: 'black', minor: true });
  k.quad('light', W - 0.6, 0.22, { at: [0, ys, zs + 0.002], rect: 'bus_led', lid: LID.SIGN, col: 0xffb040 });
  k.quad('light', 1.2, 0.18, { at: [W / 2 + 0.004, H - 0.22, doors[0].z1 - 1.6], rot: [0, HALF, 0], rect: 'bus_led', lid: LID.SIGN, col: 0xffb040, minor: true });
  k.quad('light', 0.9, 0.18, { at: [0, H - 0.25, zR - 0.006], rot: [0, PI, 0], rect: 'bus_led', lid: LID.SIGN, col: 0xffb040, minor: true });
  sideDecal(k, 't_bus', W / 2 + 0.006, B.beltMid - 0.32, -0.6, 1.6, 0.3);
  // mirrors on stalks ahead of the windscreen
  for (const s of [1, -1]) {
    k.tube('detail', [[s * (W / 2 - 0.1), H - 0.5, zF - 0.1], [s * (W / 2 + 0.08), H - 0.45, zF + 0.25], [s * (W / 2 + 0.12), H - 0.75, zF + 0.3]], 0.02, { sw: 'black', seg: 5, minor: true });
    k.box('detail', 0.1, 0.32, 0.06, { at: [s * (W / 2 + 0.12), H - 0.9, zF + 0.3], sw: 'black' });
  }
  // roof air-conditioner, rear engine grille, wheel covers
  lbox(k, 'paint', 1.5, 0.22, 2.4, 0.08, { at: [0, B.roof + B.st.crown + 0.1, 0.8], tone: TONE.P1 });
  k.quad('detail', 1.4, 0.4, { at: [0, 0.75, zR - 0.006], rot: [0, PI, 0], rect: 'grille_slat', minor: true, col1: 0x111214 });
  exhaust(k, -0.9, 0.35, zR + 0.1, 0.05);
  k.enginePos = [0, 1.0, zR + 1.0];
}

// =================================================================================================
// Small specials: buggy, go-kart, tractor, forklift
// =================================================================================================

function buildBuggy(k, def) {
  const d = def.dims;
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = -1;
  const fy = 0.42;
  const P = (x, y, z) => [x, y, z];
  const cage = 'darkAlloy';
  // floor pan + nose panel (paint)
  k.box('detail', 0.9, 0.04, 2.3, { at: [0, fy, -0.15], sw: 'aluDark' });
  k.prism('paint', [[0.35, fy + 0.02], [a0.z + 0.2, fy + 0.02], [d.length / 2, fy + 0.3], [d.length / 2 - 0.15, fy + 0.5], [0.5, fy + 0.62]], 0.95, { tone: TONE.P1, bevel: 0.03 });
  k.prism('paint', [[a1.z - 0.5, fy + 0.15], [a1.z + 0.55, fy + 0.15], [a1.z + 0.3, fy + 0.55], [a1.z - 0.45, fy + 0.6]], 1.0, { tone: TONE.P2, bevel: 0.03 });
  // tube cage
  for (const s of [1, -1]) {
    const x = s * 0.48;
    k.tube('detail', [P(x, fy, 0.9), P(x * 0.95, 1.15, 0.25), P(x * 0.85, d.height - 0.05, -0.15), P(x * 0.85, d.height - 0.05, -0.75), P(x, fy + 0.15, -1.25)], 0.028, { sw: cage, seg: 6 });
    k.tube('detail', [P(x, fy, 1.4), P(x, fy, -1.5)], 0.03, { sw: cage, seg: 6 });
    k.tube('detail', [P(x, fy + 0.5, 0.7), P(x, fy + 0.5, -0.9)], 0.025, { sw: cage, seg: 5, minor: true });
    // suspension arms
    k.tube('detail', [P(x * 0.6, fy + 0.05, a0.z), P(s * (a0.track / 2 - 0.1), a0.r, a0.z)], 0.025, { sw: 'black', seg: 5 });
    k.tube('detail', [P(x * 0.6, fy + 0.3, a0.z - 0.1), P(s * (a0.track / 2 - 0.12), a0.r + 0.18, a0.z)], 0.03, { sw: 'yellow', seg: 5, minor: true });
    k.tube('detail', [P(x * 0.6, fy + 0.05, a1.z + 0.4), P(s * (a1.track / 2 - 0.1), a1.r, a1.z)], 0.03, { sw: 'black', seg: 5 });
  }
  k.tube('detail', [P(0.41, d.height - 0.05, -0.15), P(-0.41, d.height - 0.05, -0.15)], 0.028, { sw: cage, seg: 6 });
  k.tube('detail', [P(0.41, d.height - 0.05, -0.75), P(-0.41, d.height - 0.05, -0.75)], 0.028, { sw: cage, seg: 6, minor: true });
  k.tube('detail', [P(0.46, 1.15, 0.25), P(-0.46, 1.15, 0.25)], 0.028, { sw: cage, seg: 6 });
  // roof panel
  k.box('detail', 0.8, 0.02, 0.62, { at: [0, d.height - 0.02, -0.45], sw: 'black', minor: true });
  // engine + exhaust
  k.rbox('detail', 0.6, 0.42, 0.5, 0.06, { at: [0, fy + 0.35, a1.z - 0.05], sw: 'engine', minor: true });
  exhaust(k, -0.25, fy + 0.45, a1.z - 0.55, 0.05, { len: 0.3 });
  // seats + steering
  seatsGeo(k, def, 'black', { floor: fy, w: 0.46 });
  steeringWheel(k, def.seats[0].x, fy + 0.62, def.seats[0].z + 0.5, 0.15, 0.6, { column: 0.35 });
  // lamps on the cage
  for (const s of [1, -1]) {
    k.quad('light', 0.16, 0.16, { at: [s * 0.3, 1.2, 0.3], rect: 'head_round', lid: LID.HEAD, col: COL.head, minor: false });
    k.cyl('detail', 0.09, 0.09, 0.08, { at: [s * 0.3, 1.2, 0.25], axis: 'z', sw: 'black', seg: 10, minor: true });
    k.headlightPos.push([s * 0.3, 1.2, 0.32]);
    lamp(k, 'led', s * 0.32, fy + 0.5, a1.z - 0.47, 0.1, 0.05, LID.TAIL, COL.tail, { single: true, noBezel: true });
    k.taillightPos.push([s * 0.32, fy + 0.5, a1.z - 0.5]);
  }
  headGlow(k, 0.3, 1.2, 0.27, 10);
  k.glowPool([0, 0.05, 6.6], 4.4, 12, COL.head, HEAD_POOL, LID.HEAD, 0.14);
  addWheels(k, def, { rim: 'offroad', tread: 'knobby', disc: false });
  k.collider('box', [0.55, 0.45, d.length / 2 - 0.1], [0, fy + 0.45, 0]);
  k.enginePos = [0, fy + 0.35, a1.z];
}

function buildKart(k, def) {
  const d = def.dims;
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = -1;
  const fy = 0.07;
  k.box('detail', 0.7, 0.02, 1.5, { at: [0, fy, -0.05], sw: 'aluDark' });
  for (const s of [1, -1]) k.tube('detail', [[s * 0.32, fy, 0.75], [s * 0.36, fy, -0.75]], 0.016, { sw: 'steel', seg: 5 });
  // nose cone + side pods + rear bumper
  k.prism('paint', [[0.45, fy], [d.length / 2, fy + 0.03], [d.length / 2 - 0.05, fy + 0.2], [0.55, fy + 0.25]], 0.7, { tone: TONE.P1, bevel: 0.02 });
  for (const s of [1, -1]) k.prism('paint', [[a1.z + 0.18, fy + 0.02], [a0.z - 0.16, fy + 0.02], [a0.z - 0.2, fy + 0.16], [a1.z + 0.22, fy + 0.18]], 0.16, { at: [s * 0.45, 0, 0], tone: TONE.P1, bevel: 0.015 });
  k.tube('detail', [[0.5, 0.12, -d.length / 2 + 0.05], [-0.5, 0.12, -d.length / 2 + 0.05]], 0.025, { sw: 'steel', seg: 6 });
  k.quad('detail', 0.16, 0.16, { at: [0, fy + 0.13, d.length / 2 - 0.02], rot: [-0.4, 0, 0], rect: 't_num', minor: true });
  // seat (tub), steering, engine
  const s0 = def.seats[0];
  k.rbox('detail', 0.4, 0.22, 0.42, 0.06, { at: [0, s0.h - 0.08, s0.z - 0.02], sw: 'black' });
  k.rbox('detail', 0.4, 0.42, 0.08, 0.04, { at: [0, s0.h + 0.24, s0.z - 0.24], rot: [-0.35, 0, 0], sw: 'black' });
  steeringWheel(k, 0, 0.36, 0.25, 0.13, 1.0, { column: 0.35, ratio: -4 });
  k.rbox('detail', 0.25, 0.25, 0.3, 0.04, { at: [-0.38, 0.2, s0.z - 0.1], sw: 'engine', minor: true });
  exhaust(k, -0.38, 0.25, a1.z - 0.22, 0.03, { len: 0.2 });
  k.quad('light', 0.08, 0.04, { at: [0, 0.16, -d.length / 2 + 0.03], rot: [0, PI, 0], lid: LID.TAIL, col: COL.tail, minor: true });
  addWheels(k, def, { rim: 'kart', disc: false });
  k.collider('box', [0.55, 0.15, d.length / 2 - 0.05], [0, 0.2, 0]);
  k.enginePos = [-0.38, 0.2, s0.z - 0.1];
}

function buildTractor(k, def) {
  const d = def.dims;
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = 1;
  const s0 = def.seats[0];
  // bonnet + grille
  const zf = d.length / 2;
  lbox(k, 'paint', 0.72, 0.62, 1.75, 0.08, { at: [0, 1.05, zf - 0.95], tone: TONE.P1 });
  k.quad('detail', 0.6, 0.5, { at: [0, 1.0, zf - 0.068], rect: 'grille_truck', col1: 0x111214 });
  k.box('detail', 0.5, 0.4, 1.8, { at: [0, 0.6, zf - 1.1], sw: 'engine' });
  // chassis / transmission
  k.box('detail', 0.5, 0.45, 1.2, { at: [0, 0.75, a1.z + 0.25], sw: 'darkAlloy' });
  // front axle beam
  k.box('detail', a0.track - 0.25, 0.12, 0.14, { at: [0, a0.r, a0.z], sw: 'darkAlloy', minor: true });
  // rear mudguards (paint) + platform
  for (const s of [1, -1]) {
    const x = s * (a1.track / 2);
    k.torus('paint', a1.r + 0.08, 0.02, { at: [x, a1.r, a1.z], rot: [0.3, HALF, 0], arc: PI * 0.8, tone: TONE.P1, rs: 4, ts: 10, minor: true });
    k.box('paint', a1.w + 0.08, 0.03, 0.9, { at: [x, a1.r * 2 + 0.1, a1.z], tone: TONE.P1 });
  }
  k.box('detail', 1.1, 0.05, 1.0, { at: [0, s0.y - 0.05, s0.z + 0.2], sw: 'black' });
  // seat, steering wheel, cabin frame with glass
  seatsGeo(k, def, 'black', { floor: s0.y - 0.05, w: 0.48 });
  steeringWheel(k, 0, s0.h + 0.45, s0.z + 0.55, 0.2, 0.9, { column: 0.45, ratio: -6 });
  const y0 = s0.y + 0.05;
  const y1 = d.height - 0.05;
  const cz0 = a1.z - 0.55;
  const cz1 = a1.z + 0.95;
  const cx = 0.68;
  for (const sx of [1, -1]) for (const sz of [cz0, cz1]) k.box('detail', 0.05, y1 - y0, 0.05, { at: [sx * cx, (y0 + y1) / 2, sz], sw: 'black' });
  lbox(k, 'paint', cx * 2 + 0.12, 0.08, cz1 - cz0 + 0.2, 0.03, { at: [0, y1, (cz0 + cz1) / 2], tone: TONE.P2 });
  k.quad('glass', (cz1 - cz0), y1 - y0 - 0.1, { at: [cx, (y0 + y1) / 2, (cz0 + cz1) / 2], rot: [0, HALF, 0], pane: 'sideL', zone: 'left', glassSw: 'glassClear', mirror: true });
  k.quad('glass', cx * 2, y1 - y0 - 0.3, { at: [0, (y0 + y1) / 2 + 0.1, cz1], pane: 'windscreen', zone: 'front', glassSw: 'glassWind' });
  k.quad('glass', cx * 2, y1 - y0 - 0.3, { at: [0, (y0 + y1) / 2 + 0.1, cz0], rot: [0, PI, 0], pane: 'rear', zone: 'rear', glassSw: 'glassClear' });
  k.bone('doorL', 'body', [cx, (y0 + y1) / 2, cz1]);
  k.joint('doorL', 'doorL', 'hinge', { side: 'left', door: true, seat: 0, max: 1.2 });
  // exhaust stack + beacon + lamps
  k.cyl('detail', 0.05, 0.05, 1.3, { at: [-0.25, 1.85, zf - 0.55], sw: 'black', seg: 8 });
  k.exhausts.push([-0.25, 2.5, zf - 0.55]);
  beacon(k, -0.5, y1 + 0.04, cz0 + 0.15);
  for (const s of [1, -1]) {
    lamp(k, 'head_square', s * 0.22, 1.18, zf - 0.07, 0.16, 0.08, LID.HEAD, COL.head, { single: true, noBezel: true });
    k.headlightPos.push([s * 0.22, 1.18, zf]);
    k.quad('light', 0.14, 0.08, { at: [s * 0.45, y1 - 0.08, cz1 + 0.12], rect: 'head_square', lid: LID.HIGH, col: COL.work, minor: true });
    lamp(k, 'tail_classic', s * 0.6, a1.r * 2 + 0.2, cz0 - 0.3, 0.12, 0.08, LID.TAIL, COL.tail, { single: true, noBezel: true });
    k.taillightPos.push([s * 0.6, a1.r * 2 + 0.2, cz0 - 0.32]);
  }
  headGlow(k, 0.22, 1.18, zf - 0.07, 11);
  k.glowPool([0, 0.05, zf + 6.2], 4.2, 12, COL.head, HEAD_POOL, LID.HEAD, 0.14);
  plate(k, 0, 0.9, a1.z - 0.8, true, undefined, { w: 0.23 });
  // three-point hitch
  k.box('detail', 0.8, 0.08, 0.08, { at: [0, 0.55, a1.z - 0.85], sw: 'darkAlloy', minor: true });
  addWheels(k, def, { rim: 'offroad', tread: 'knobby', disc: false, rimRatioB: 0.55, rimRatioF: 0.55 });
  k.collider('box', [0.45, 0.4, 1.0], [0, 0.95, zf - 1.0]);
  k.collider('box', [0.75, (y1 - y0) / 2, 0.85], [0, (y0 + y1) / 2, a1.z + 0.2]);
  k.enginePos = [0, 0.9, zf - 0.9];
}

function buildForklift(k, def) {
  const d = def.dims;
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = -1;
  const s0 = def.seats[0];
  const zf = d.length / 2;
  // chassis + counterweight
  lbox(k, 'paint', d.width - 0.04, 0.55, 1.75, 0.06, { at: [0, 0.55, a1.z + 0.55], tone: TONE.P1 });
  lbox(k, 'paint', d.width, 0.75, 0.5, 0.12, { at: [0, 0.68, a1.z - 0.2], tone: TONE.P2 });
  k.quad('detail', d.width - 0.2, 0.1, { at: [0, 0.4, a1.z - 0.452], rot: [0, PI, 0], rect: 'hazard', minor: true });
  k.box('detail', 0.6, 0.1, 0.55, { at: [0, s0.y, s0.z + 0.35], sw: 'black' });
  seatsGeo(k, def, 'black', { floor: s0.y, w: 0.5 });
  steeringWheel(k, 0, s0.h + 0.35, s0.z + 0.5, 0.15, 0.7, { column: 0.4, wheel: 2, ratio: 6 });
  // overhead guard
  const yg = 2.05;
  for (const sx of [1, -1]) {
    k.tube('detail', [[sx * 0.5, 0.75, a0.z - 0.1], [sx * 0.5, yg, a0.z - 0.25]], 0.035, { sw: 'black', seg: 6 });
    k.tube('detail', [[sx * 0.5, 0.95, a1.z - 0.1], [sx * 0.5, yg, a1.z + 0.05]], 0.035, { sw: 'black', seg: 6 });
  }
  k.quad('detail', 1.0, a0.z - a1.z - 0.1, { at: [0, yg + 0.02, (a0.z + a1.z) / 2 - 0.1], rot: [-HALF, 0, 0], rect: 'grille_mesh', col1: 0x111214 });
  k.box('detail', 1.05, 0.04, a0.z - a1.z, { at: [0, yg, (a0.z + a1.z) / 2 - 0.1], sw: 'black', only1: true });
  // mast (tilts) + carriage / forks (raise)
  const zm = a0.z + 0.42;
  k.bone('mast', 'body', [0, 0.25, zm]);
  k.joint('mast', 'mast', 'lift', { dir: -1, max: 0.08 });
  for (const sx of [1, -1]) k.box('detail', 0.08, 2.05, 0.12, { at: [sx * 0.33, 1.15, zm], sw: 'darkAlloy', bone: 'mast' });
  k.box('detail', 0.74, 0.08, 0.1, { at: [0, 2.12, zm], sw: 'darkAlloy', bone: 'mast' });
  k.bone('forks', 'mast', [0, 0.15, zm + 0.1]);
  k.joint('forks', 'forks', 'raise', { len: 1.85 });
  k.box('detail', 0.9, 0.45, 0.05, { at: [0, 0.4, zm + 0.12], sw: 'black', bone: 'forks' });
  k.quad('detail', 0.85, 0.4, { at: [0, 0.4, zm + 0.146], rect: 'grille_mesh', bone: 'forks', minor: true });
  for (const sx of [1, -1]) {
    k.box('detail', 0.1, 0.05, 1.1, { at: [sx * 0.28, 0.08, zm + 0.66], sw: 'steel', bone: 'forks' });
    k.box('detail', 0.1, 0.4, 0.05, { at: [sx * 0.28, 0.27, zm + 0.13], sw: 'steel', bone: 'forks', minor: true });
  }
  // lamps + beacon
  beacon(k, 0, yg + 0.04, a1.z + 0.15);
  for (const s of [1, -1]) {
    k.quad('light', 0.12, 0.08, { at: [s * 0.45, 1.9, a0.z - 0.15], rect: 'head_square', lid: LID.HEAD, col: COL.work });
    k.headlightPos.push([s * 0.45, 1.9, a0.z - 0.12]);
    lamp(k, 'tail_classic', s * 0.42, 0.95, a1.z - 0.45, 0.1, 0.06, LID.TAIL, COL.tail, { single: true, noBezel: true });
    k.taillightPos.push([s * 0.42, 0.95, a1.z - 0.47]);
  }
  k.glowCone([0.45, 1.88, a0.z - 0.1], 7, 0.08, 1.2, COL.work, 0.06, LID.HEAD, 0.25);
  k.glowCone([-0.45, 1.88, a0.z - 0.1], 7, 0.08, 1.2, COL.work, 0.06, LID.HEAD, 0.25);
  exhaust(k, -0.45, 0.3, a1.z - 0.35, 0.03);
  addWheels(k, def, { rim: 'steel', tread: 'truck', disc: false });
  k.collider('box', [d.width / 2, 0.45, 1.05], [0, 0.6, (a0.z + a1.z) / 2 - 0.2]);
  k.collider('box', [0.5, 0.05, (a0.z - a1.z) / 2], [0, yg, (a0.z + a1.z) / 2 - 0.1]);
  k.enginePos = [0, 0.7, a1.z + 0.3];
  void zf;
}

// =================================================================================================
// Two-wheelers
// =================================================================================================

/**
 * fork bone at the steering head (raked), linked to the front wheel; handlebar anchors.
 * head: [y, z] of the steering head top; axle: [y, z] of the front axle.
 */
function frontEnd(k, head, axle, o) {
  const rake = Math.atan2(axle[1] - head[1] > 0 ? axle[1] - head[1] : 0.0001, head[0] - axle[0]);
  k.bone('fork', 'body', [0, head[0], head[1]], [-rake, 0, 0]);
  k.link('fork', 0, 'y', 1);
  const len = Math.hypot(head[0] - axle[0], axle[1] - head[1]);
  const mid = [(head[0] + axle[0]) / 2, (head[1] + axle[1]) / 2];
  const fw = o.forkW || 0.1;
  for (const s of [1, -1]) k.cyl('detail', o.forkR || 0.025, o.forkR || 0.025, len, { at: [s * fw, mid[0], mid[1]], rot: [-rake, 0, 0], sw: o.forkSw || 'chrome', seg: 8, bone: 'fork' });
  // handlebar
  const hb = o.bar || [0.34, 0.12, -0.08];
  const hy = head[0] + hb[1];
  const hz = head[1] + hb[2];
  k.tube('detail', [[hb[0], hy + 0.02, hz - 0.05], [hb[0] * 0.5, hy, hz], [-hb[0] * 0.5, hy, hz], [-hb[0], hy + 0.02, hz - 0.05]], 0.012, { sw: o.barSw || 'black', seg: 5, bone: 'fork' });
  for (const s of [1, -1]) k.cyl('detail', 0.017, 0.017, 0.12, { at: [s * (hb[0] + 0.04), hy + 0.02, hz - 0.05], axis: 'x', sw: 'rubber', seg: 6, bone: 'fork', minor: true });
  k.anchor('handlebarL', 'fork', [hb[0] + 0.03, hy + 0.02, hz - 0.05]);
  k.anchor('handlebarR', 'fork', [-(hb[0] + 0.03), hy + 0.02, hz - 0.05]);
  return { rake, hy, hz };
}

function bikeLights(k, hz, hy, tz, ty, o) {
  const r = (o && o.headR) || 0.09;
  k.quad('light', r * 2, r * 2, { at: [0, hy, hz], rect: 'head_round', lid: LID.HEAD, col: COL.head, bone: 'fork' });
  k.headlightPos.push([0, hy, hz + 0.02]);
  k.halo([0, hy, hz + 0.05], 0.45, COL.head, 0.75, LID.HEAD, 0);
  k.glowCone([0, hy - 0.02, hz + 0.05], 10, 0.08, 1.8, COL.head, 0.07, LID.HEAD, 0.06);
  k.glowPool([0, 0.05, hz + 5.6], 3.4, 11, COL.head, HEAD_POOL * 0.85, LID.HEAD, 0.12);
  k.quad('light', 0.12, 0.05, { at: [0, ty, tz], rot: [0, PI, 0], rect: 'led', lid: LID.TAIL, col: COL.tail });
  k.taillightPos.push([0, ty, tz - 0.02]);
  k.halo([0, ty, tz - 0.05], 0.35, COL.tail, 0.6, LID.TAIL, PI);
  if (!(o && o.noInd)) {
    for (const s of [1, -1]) {
      k.cyl('light', 0.022, 0.022, 0.06, { at: [s * 0.13, hy - 0.02, hz - 0.06], axis: 'z', lid: s > 0 ? LID.IND_L : LID.IND_R, col: COL.ind, seg: 6, bone: 'fork', minor: true });
      k.cyl('light', 0.02, 0.02, 0.06, { at: [s * 0.12, ty, tz + 0.04], axis: 'z', lid: s > 0 ? LID.IND_L : LID.IND_R, col: COL.ind, seg: 6, minor: true });
    }
  }
}

function buildMotorcycle(k, def) {
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = 0;
  const s0 = def.seats[0];
  const fe = frontEnd(k, [0.98, 0.5], [a0.r, a0.z], { forkW: 0.09, forkR: 0.028, bar: [0.3, 0.06, -0.12], forkSw: 'gold' });
  // frame (twin spar), swingarm
  for (const s of [1, -1]) {
    k.tube('detail', [[s * 0.07, 0.95, 0.47], [s * 0.13, 0.78, 0.15], [s * 0.1, 0.5, -0.25]], 0.03, { sw: 'alu', seg: 6 });
    k.tube('detail', [[s * 0.09, 0.47, -0.22], [s * 0.1, a1.r, a1.z]], 0.025, { sw: 'alu', seg: 6 });
  }
  // tank + fairing + tail (paint)
  k.sphere('paint', 0.16, 0.13, 0.3, { at: [0, 0.9, 0.18], tone: TONE.P1, ws: 12, hs: 8 });
  k.prism('paint', [[0.62, 0.62], [0.6, 1.02], [0.42, 1.08], [0.28, 0.95], [0.3, 0.6]], 0.3, { tone: TONE.P1, bevel: 0.04, bone: 'fork' });
  k.prism('paint', [[-0.15, 0.78], [-0.75, 0.92], [-0.8, 0.86], [-0.3, 0.66]], 0.2, { tone: TONE.P1, bevel: 0.03 });
  k.prism('paint', [[0.3, 0.42], [0.35, 0.75], [0.0, 0.62], [-0.05, 0.4]], 0.34, { tone: TONE.P2, bevel: 0.03, minor: true });
  // seat
  k.rbox('detail', 0.24, 0.07, 0.62, 0.03, { at: [0, s0.h - 0.02, -0.33], rot: [0.08, 0, 0], sw: 'black' });
  k.cyl('glass', 0.11, 0.13, 0.16, { at: [0, 1.12, 0.52], rot: [-0.9, 0, 0], seg: 10, open: true, bone: 'fork', pane: 'screen', zone: 'front', glassSw: 'glassTint', minor: true });
  // engine block + exhaust
  k.rbox('detail', 0.28, 0.32, 0.38, 0.05, { at: [0, 0.42, 0.08], sw: 'engine' });
  k.box('detail', 0.26, 0.2, 0.2, { at: [0, 0.65, 0.18], rot: [0.3, 0, 0], sw: 'darkAlloy', minor: true });
  k.tube('detail', [[-0.06, 0.38, 0.3], [-0.1, 0.22, 0.12], [-0.14, 0.3, -0.35], [-0.16, 0.55, -0.6]], 0.03, { sw: 'exhaust', seg: 6 });
  k.cyl('detail', 0.06, 0.055, 0.32, { at: [-0.16, 0.55, -0.6], rot: [-1.2, 0, 0], sw: 'darkAlloy', seg: 10 });
  k.exhausts.push([-0.16, 0.6, -0.76]);
  // chain, fenders, plate, mirrors, pegs
  k.quad('detail', 0.75, 0.05, { at: [0.09, 0.32, (a1.z - 0.05) / 2], rot: [0.08, HALF, 0], rect: 'chain', minor: true });
  k.torus('detail', a0.r + 0.05, 0.03, { at: [0, a0.r, a0.z], rot: [1.2, HALF, 0], arc: 1.6, sw: 'black', rs: 3, ts: 8, minor: true, bone: 'fork' });
  plate(k, 0, 0.62, -0.86, true, undefined, { w: 0.2, tilt: -0.3 });
  for (const s of [1, -1]) {
    k.tube('detail', [[s * 0.22, fe.hy, fe.hz], [s * 0.28, fe.hy + 0.18, fe.hz - 0.04]], 0.008, { sw: 'black', seg: 4, bone: 'fork', minor: true });
    k.box('detail', 0.1, 0.06, 0.02, { at: [s * 0.29, fe.hy + 0.2, fe.hz - 0.04], sw: 'mirror', bone: 'fork', minor: true });
    k.box('detail', 0.1, 0.025, 0.04, { at: [s * 0.2, 0.36, -0.1], sw: 'alu', minor: true });
  }
  k.anchor('footPegL', 'body', [0.2, 0.36, -0.1]);
  k.anchor('footPegR', 'body', [-0.2, 0.36, -0.1]);
  bikeLights(k, 0.625, 0.86, -0.82, 0.8, { headR: 0.08 });
  addWheels(k, def, { rim: 'moto', bike: true, rimRatio: 0.7, caliper: 'caliper' });
  k.collider('box', [0.18, 0.4, 0.95], [0, 0.55, 0]);
  k.enginePos = [0, 0.45, 0.08];
}

function buildScooter(k, def) {
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = 1;
  const s0 = def.seats[0];
  const fe = frontEnd(k, [0.95, 0.5], [a0.r, a0.z], { forkW: 0.07, forkR: 0.02, bar: [0.3, 0.1, -0.06], forkSw: 'black' });
  // front apron (on the body) + floorboard + rear body
  k.prism('paint', [[0.62, 0.3], [0.5, 0.95], [0.38, 0.95], [0.42, 0.42], [0.25, 0.25]], 0.42, { tone: TONE.P1, bevel: 0.05 });
  k.box('detail', 0.36, 0.05, 0.5, { at: [0, 0.27, 0.05], sw: 'black' });
  k.prism('paint', [[0.25, 0.2], [0.28, 0.3], [-0.2, 0.62], [-0.62, 0.66], [-0.74, 0.5], [-0.65, 0.3], [-0.2, 0.2]], 0.36, { tone: TONE.P2, bevel: 0.06 });
  k.rbox('detail', 0.3, 0.09, 0.55, 0.04, { at: [0, s0.h - 0.03, -0.3], sw: 'black' });
  // handlebar cowl with the headlight (steers)
  k.sphere('paint', 0.15, 0.08, 0.12, { at: [0, fe.hy + 0.02, fe.hz + 0.02], tone: TONE.P1, bone: 'fork', ws: 10, hs: 6 });
  k.torus('paint', a0.r + 0.04, 0.035, { at: [0, a0.r, a0.z], rot: [1.1, HALF, 0], arc: 1.8, tone: TONE.P1, rs: 4, ts: 8, bone: 'fork', minor: true });
  // engine / swingarm unit + muffler
  k.rbox('detail', 0.18, 0.2, 0.5, 0.05, { at: [0.08, 0.28, a1.z + 0.2], sw: 'engine' });
  k.cyl('detail', 0.055, 0.05, 0.36, { at: [-0.13, 0.3, a1.z + 0.05], axis: 'z', sw: 'darkAlloy', seg: 10 });
  k.exhausts.push([-0.13, 0.3, a1.z - 0.14]);
  // rear carrier
  k.box('detail', 0.26, 0.02, 0.3, { at: [0, 0.75, -0.78], sw: 'black', minor: true });
  plate(k, 0, 0.5, -0.8, true, undefined, { w: 0.2, tilt: -0.2 });
  for (const s of [1, -1]) {
    k.tube('detail', [[s * 0.2, fe.hy, fe.hz], [s * 0.26, fe.hy + 0.2, fe.hz - 0.02]], 0.007, { sw: 'chrome', seg: 4, bone: 'fork', minor: true });
    k.cyl('detail', 0.045, 0.045, 0.015, { at: [s * 0.26, fe.hy + 0.22, fe.hz - 0.02], axis: 'z', sw: 'mirror', seg: 8, bone: 'fork', minor: true });
  }
  k.anchor('footPegL', 'body', [0.12, 0.3, 0.05]);
  k.anchor('footPegR', 'body', [-0.12, 0.3, 0.05]);
  bikeLights(k, fe.hz + 0.14, fe.hy + 0.02, -0.75, 0.62, { headR: 0.06 });
  addWheels(k, def, { rim: 'moto', bike: true, rimRatio: 0.58 });
  k.collider('box', [0.18, 0.38, 0.85], [0, 0.5, 0]);
  k.enginePos = [0.08, 0.3, a1.z + 0.2];
}

function buildDirtBike(k, def) {
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = 0;
  const s0 = def.seats[0];
  const fe = frontEnd(k, [1.1, 0.48], [a0.r, a0.z], { forkW: 0.09, forkR: 0.03, bar: [0.38, 0.14, -0.1], forkSw: 'gold' });
  for (const s of [1, -1]) {
    k.tube('detail', [[s * 0.04, 1.05, 0.45], [s * 0.08, 0.6, 0.15], [s * 0.08, 0.38, -0.1], [s * 0.06, 0.55, -0.35]], 0.022, { sw: 'darkAlloy', seg: 6 });
    k.tube('detail', [[s * 0.08, 0.45, -0.12], [s * 0.09, a1.r, a1.z]], 0.025, { sw: 'alu', seg: 6 });
  }
  // tank / shrouds / side panels / fenders (paint)
  k.prism('paint', [[0.42, 1.0], [0.35, 1.08], [-0.1, 1.0], [-0.05, 0.82], [0.32, 0.75]], 0.3, { tone: TONE.P1, bevel: 0.04 });
  k.prism('paint', [[-0.1, 0.95], [-0.75, 1.02], [-0.8, 0.96], [-0.2, 0.72]], 0.18, { tone: TONE.P1, bevel: 0.03 });
  k.prism('paint', [[0.7, 0.86], [0.62, 0.92], [0.25, 0.9], [0.3, 0.84]], 0.14, { tone: TONE.P1, bevel: 0.02, bone: 'fork' });
  k.rbox('detail', 0.2, 0.06, 0.72, 0.025, { at: [0, s0.h - 0.02, -0.25], rot: [0.05, 0, 0], sw: 'black' });
  k.quad('detail', 0.2, 0.18, { at: [0, fe.hy - 0.15, fe.hz + 0.12], rot: [-0.3, 0, 0], rect: 't_num', bone: 'fork', minor: true });
  // engine + upswept exhaust
  k.rbox('detail', 0.22, 0.3, 0.32, 0.04, { at: [0, 0.48, 0.12], sw: 'engine' });
  k.tube('detail', [[-0.04, 0.55, 0.3], [-0.1, 0.4, 0.2], [-0.13, 0.55, -0.25], [-0.13, 0.82, -0.55]], 0.026, { sw: 'exhaust', seg: 6 });
  k.cyl('detail', 0.05, 0.045, 0.28, { at: [-0.13, 0.82, -0.58], rot: [-1.35, 0, 0], sw: 'alu', seg: 8 });
  k.exhausts.push([-0.13, 0.84, -0.72]);
  k.quad('detail', 0.75, 0.05, { at: [0.08, 0.38, (a1.z + 0.05) / 2], rot: [0.1, HALF, 0], rect: 'chain', minor: true });
  plate(k, 0, 0.82, -0.88, true, undefined, { w: 0.17, tilt: -0.5 });
  k.anchor('footPegL', 'body', [0.18, 0.4, -0.08]);
  k.anchor('footPegR', 'body', [-0.18, 0.4, -0.08]);
  for (const s of [1, -1]) k.box('detail', 0.1, 0.025, 0.04, { at: [s * 0.18, 0.4, -0.08], sw: 'steel', minor: true });
  bikeLights(k, 0.62, 0.98, -0.82, 0.94, { headR: 0.065, noInd: true });
  addWheels(k, def, { rim: 'bicycle', bike: true, rimRatio: 0.74, tread: 'knobby', caliper: 'caliperY' });
  k.collider('box', [0.18, 0.45, 0.95], [0, 0.6, 0]);
  k.enginePos = [0, 0.48, 0.12];
}

function buildBicycle(k, def) {
  const a0 = def.axles[0];
  const a1 = def.axles[1];
  k.plate = -1;
  const s0 = def.seats[0];
  const fe = frontEnd(k, [0.92, 0.42], [a0.r, a0.z], { forkW: 0.045, forkR: 0.013, bar: [0.28, 0.12, -0.2], forkSw: 'chrome', barSw: 'chrome' });
  // step-through frame (paint), crank on bone 'crank'
  const bb = [0.28, -0.02];
  const tube = (pts, r) => k.tube('paint', pts, r || 0.019, { tone: TONE.P1, seg: 6 });
  tube([[0, 0.88, 0.42], [0, 0.62, 0.3], [0, 0.34, 0.08], [0, bb[0], bb[1]]], 0.022);
  tube([[0, 0.78, 0.4], [0, 0.45, 0.2]], 0.016);
  tube([[0, bb[0], bb[1]], [0, 0.86, -0.22]], 0.02);
  for (const s of [1, -1]) {
    tube([[s * 0.04, bb[0], bb[1]], [s * 0.05, a1.r, a1.z]], 0.012);
    tube([[s * 0.03, 0.8, -0.2], [s * 0.05, a1.r, a1.z]], 0.011);
  }
  // saddle + post
  k.cyl('detail', 0.013, 0.013, 0.16, { at: [0, 0.92, -0.235], rot: [0.3, 0, 0], sw: 'chrome', seg: 6, minor: true });
  k.rbox('detail', 0.18, 0.06, 0.26, 0.03, { at: [0, s0.h - 0.03, -0.27], sw: 'black' });
  // crank + pedals + chain guard
  k.bone('crank', 'body', [0, bb[0], bb[1]]);
  k.box('detail', 0.02, 0.32, 0.03, { at: [0.07, bb[0], bb[1]], sw: 'steel', bone: 'crank', minor: true });
  k.box('detail', 0.02, 0.32, 0.03, { at: [-0.07, bb[0], bb[1]], sw: 'steel', bone: 'crank', minor: true });
  for (const s of [1, -1]) k.box('detail', 0.1, 0.02, 0.06, { at: [s * 0.12, bb[0] + s * 0.16, bb[1]], sw: 'black', bone: 'crank' });
  k.cyl('detail', 0.09, 0.09, 0.01, { at: [0.05, bb[0], bb[1]], axis: 'x', sw: 'steel', seg: 12, bone: 'crank', minor: true });
  k.prism('paint', [[bb[1] + 0.12, bb[0] + 0.1], [a1.z - 0.05, a1.r + 0.06], [a1.z - 0.05, a1.r - 0.04], [bb[1] + 0.1, bb[0] - 0.1]], 0.02, { at: [0.075, 0, 0], tone: TONE.P1 });
  k.anchor('footPegL', 'crank', [0.12, bb[0] + 0.16, bb[1]]);
  k.anchor('footPegR', 'crank', [-0.12, bb[0] - 0.16, bb[1]]);
  // fenders, front basket, rear carrier, stand
  k.torus('detail', a0.r + 0.035, 0.022, { at: [0, a0.r, a0.z], rot: [1.0, HALF, 0], arc: 1.9, sw: 'alu', rs: 3, ts: 10, bone: 'fork', minor: true });
  k.torus('detail', a1.r + 0.035, 0.022, { at: [0, a1.r, a1.z], rot: [0.1, HALF, 0], arc: 2.0, sw: 'alu', rs: 3, ts: 10, minor: true });
  const bz = fe.hz + 0.25;
  const by = fe.hy - 0.12;
  const bw = 0.34;
  const bh = 0.24;
  const bd = 0.26;
  k.quad('detail', bw, bh, { at: [0, by, bz + bd / 2], rect: 'grille_mesh', bone: 'fork', col1: 0x8e9298 });
  k.quad('detail', bw, bh, { at: [0, by, bz - bd / 2], rot: [0, PI, 0], rect: 'grille_mesh', bone: 'fork', minor: true });
  k.quad('detail', bd, bh, { at: [bw / 2, by, bz], rot: [0, HALF, 0], rect: 'grille_mesh', bone: 'fork', mirror: true, minor: true });
  k.quad('detail', bw, bd, { at: [0, by - bh / 2, bz], rot: [-HALF, 0, 0], rect: 'grille_mesh', bone: 'fork', minor: true });
  k.box('detail', 0.2, 0.02, 0.34, { at: [0, 0.8, -0.58], sw: 'chrome', minor: true });
  k.box('detail', 0.02, 0.3, 0.02, { at: [-0.06, 0.18, -0.2], rot: [0, 0, 0.3], sw: 'steel', minor: true });
  // dynamo lamp + rear reflector
  k.cyl('detail', 0.035, 0.035, 0.07, { at: [0, fe.hy - 0.28, fe.hz + 0.12], axis: 'z', sw: 'chrome', seg: 8, bone: 'fork', minor: true });
  k.quad('light', 0.06, 0.06, { at: [0, fe.hy - 0.28, fe.hz + 0.156], rect: 'head_round', lid: LID.HEAD, col: COL.head, bone: 'fork' });
  k.headlightPos.push([0, fe.hy - 0.28, fe.hz + 0.17]);
  k.halo([0, fe.hy - 0.28, fe.hz + 0.2], 0.28, COL.head, 0.6, LID.HEAD, 0);
  k.glowCone([0, fe.hy - 0.28, fe.hz + 0.18], 6, 0.04, 1.0, COL.head, 0.06, LID.HEAD, 0.1);
  k.quad('light', 0.07, 0.04, { at: [0, 0.78, -0.76], rot: [0, PI, 0], sw: 'lens', lid: LID.TAIL, col: COL.tail });
  k.taillightPos.push([0, 0.78, -0.78]);
  addWheels(k, def, { rim: 'bicycle', bike: true, rimRatio: 0.88, disc: false });
  k.collider('box', [0.12, 0.42, 0.85], [0, 0.55, 0]);
  k.enginePos = [0, bb[0], bb[1]];
}

// =================================================================================================
// Trailer (model-only id)
// =================================================================================================

function buildTrailer(k, def) {
  const d = def.dims;
  const L = d.length;
  const W = d.width;
  const zF = L / 2;
  const zR = -L / 2;
  k.plate = 2;
  const y0 = 1.25;
  cargoBox(k, W / 2, y0, d.height, zR, zF, { tone: TONE.P1 });
  k.box('detail', 0.16, 0.3, L - 0.4, { at: [0.45, y0 - 0.18, 0], sw: 'black', mirror: true });
  sideDecal(k, 't_delivery', W / 2 + 0.006, (y0 + d.height) / 2 + 0.1, 0, 4.2, 1.6);
  // landing legs + kingpin plate
  for (const s of [1, -1]) k.box('detail', 0.1, y0 - 0.15, 0.1, { at: [s * 0.8, (y0 - 0.15) / 2 + 0.08, zF - 2.4], sw: 'darkAlloy' });
  k.box('detail', 1.8, 0.1, 0.3, { at: [0, 0.1, zF - 2.4], sw: 'darkAlloy', minor: true });
  k.cyl('detail', 0.045, 0.045, 0.1, { at: [0, y0 - 0.12, zF - (def.flags.kingpinZ ? zF - def.flags.kingpinZ : 0.9)], sw: 'steel', seg: 8, minor: true });
  // barn doors at the back
  for (const s of [1, -1]) {
    const name = 'doorB' + (s > 0 ? 'L' : 'R');
    k.bone(name, 'body', [s * (W / 2 - 0.02), (y0 + d.height) / 2, zR - 0.01]);
    k.joint(name, name, 'hinge', { side: s > 0 ? 'left' : 'right', max: 2.6, door: true });
    k.box('detail', W / 2 - 0.04, d.height - y0 - 0.1, 0.03, { at: [s * (W / 4), (y0 + d.height) / 2, zR - 0.02], sw: 'alu', bone: name });
    k.box('detail', 0.03, d.height - y0 - 0.3, 0.03, { at: [s * (W / 4), (y0 + d.height) / 2, zR - 0.045], sw: 'chromeDark', bone: name, minor: true });
  }
  mudguards(k, def, 0);
  truckRear(k, def, zR, y0 - 0.25, W / 2 - 0.05);
  addWheels(k, def, { rim: 'truck', tread: 'truck' });
  k.collider('box', [W / 2, (d.height - y0) / 2, L / 2], [0, (d.height + y0) / 2, 0]);
  k.enginePos = [0, y0, zF - 1];
}

// =================================================================================================
// Dispatcher + cache
// =================================================================================================

const BUILDERS = {
  hatch: buildHatch,
  sedan: buildSedan,
  wagon: buildWagon,
  kei: buildKei,
  keitruck: buildKeiTruck,
  coupe: buildCoupe,
  supercar: buildSupercar,
  muscle: buildMuscle,
  suv: buildSuv,
  offroad: buildOffroad,
  pickup: (k, def) => buildPickup(k, def, false),
  van: buildVan,
  minivan: buildMinivan,
  taxi: buildTaxi,
  police: (k, def) => buildPolice(k, def, false),
  police_suv: (k, def) => buildPolice(k, def, true),
  swat: buildSwat,
  ambulance: buildAmbulance,
  firetruck: buildFireTruck,
  bus: buildBus,
  boxtruck: buildBoxTruck,
  semi: buildSemi,
  garbage: buildGarbage,
  tow: buildTow,
  limo: buildLimo,
  monster: (k, def) => buildPickup(k, def, true),
  buggy: buildBuggy,
  kart: buildKart,
  tractor: buildTractor,
  forklift: buildForklift,
  motorcycle: buildMotorcycle,
  scooter: buildScooter,
  dirtbike: buildDirtBike,
  bicycle: buildBicycle,
  trailer: buildTrailer,
};

const cache = new Map();

/** true when models_road.js builds this definition */
export function isRoadDef(def) {
  return !!(def && BUILDERS[def.body || (def.flags && def.flags.body)]);
}

/**
 * roadBlueprint(def, lod) → cached blueprint (shared by every instance of that id / lod).
 * @param {object} def vehicle definition
 * @param {number} lod 0 | 1
 */
export function roadBlueprint(def, lod) {
  const l = lod === 1 ? 1 : 0;
  const key = def.id + '|' + l;
  let bp = cache.get(key);
  if (bp) return bp;
  const k = new Kit(def, l);
  if (def.livery) k.livery = { c2: def.livery.c2 !== undefined ? def.livery.c2 : 0x141416, c3: def.livery.c3 !== undefined ? def.livery.c3 : 0xffffff };
  const build = BUILDERS[def.body || (def.flags && def.flags.body)] || buildSedan;
  build(k, def);
  bp = k.finish();
  cache.set(key, bp);
  return bp;
}

/**
 * buildRoadVehicle(def, opts) → model (ARCHITECTURE §10.1). opts: {color, color2, color3, seed, lod}
 * @param {object} def
 * @param {object} [opts]
 */
export function buildRoadVehicle(def, opts) {
  const o = opts || {};
  return instantiateKit(roadBlueprint(def, o.lod), o);
}

/** drop cached blueprints (geometry stays with live instances until they are disposed) */
export function clearRoadCache() {
  cache.clear();
}

export default buildRoadVehicle;
