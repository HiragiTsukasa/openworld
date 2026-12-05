// MUGEN CITY — props: procedural model builders (pure helper, no system).
//
// MODELS[kind](k, v, A) fills a Kit `k` for variant `v` (atlas `A` for printed faces). Models are
// authored facing +Z, origin at the ground centre, metres, mid-poly with smooth cylinders and
// bevel-ish rounded boxes. Colours are sRGB hex; `k.m(roughness, metalness, glowCode)`.
// Named ranges (`k.begin/end`) mark parts switched at runtime (signal lenses, lamp heads).

import { SLOT } from './prop_kit.js';

const TAU = Math.PI * 2;

// ---- material shorthands --------------------------------------------------------------------------
const galv = (k) => k.c(0xa9b0b4).m(0.36, 0.85);
const darkMetal = (k) => k.c(0x34393d).m(0.5, 0.55);
const concrete = (k, c = 0xaaa69d) => k.c(c).m(0.93, 0);
const wood = (k, c = 0x8a5a32) => k.c(c).m(0.78, 0);
const rubber = (k) => k.c(0x1b1b1c).m(0.92, 0);
const plastic = (k, c) => k.c(c).m(0.42, 0);
const paint = (k, c, r = 0.48, m = 0.25) => k.c(c).m(r, m);

/** additive ground pool + light cone under a lamp at (x, y, z) */
function lampGlow(k, x, y, z, r = 3.4, cone = true, col = 0xffe2b0) {
  const s = k.slot;
  k.s(SLOT.GLOW).c(col).m(1, 0, 0);
  if (cone) {
    const seg = 10;
    const r0 = 0.25;
    const r1 = Math.min(r * 0.62, 2.6);
    const P = k.parts[SLOT.GLOW];
    const base = P.count;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      k._v(P, x + ca * r0, y - 0.05, z + sa * r0, ca, 0, sa, 0.75, 0.98);
      k._v(P, x + ca * r1, 0.2, z + sa * r1, ca, 0, sa, 0.75, 0.02);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2;
      P.i.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  k.lamp(x, y, z, r, col);
  k.s(s);
}

/** wheel ring (bicycle) in the YZ plane at x */
function ring(k, x, y, z, r, tr, n = 10, seg = 3) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    pts.push([x, y + Math.sin(a) * r, z + Math.cos(a) * r]);
  }
  k.path(pts, tr, seg);
}

// ---- builders ---------------------------------------------------------------------------------------

export const MODELS = {
  street_light(k, v) {
    if (v === 1) {
      // old-town / park lantern post
      paint(k, 0x1f2326, 0.55, 0.6);
      k.cyl(0, 0, 0, 0.16, 0.13, 0.35, 10, true);
      k.cyl(0, 0.35, 0, 0.07, 0.06, 3.3, 8, false);
      k.box(0, 3.66, 0, 0.42, 0.06, 0.42);
      k.box(0, 3.69, 0, 0.12, 0.06, 0.12);
      k.c(0xfff0d0).m(0.3, 0, 1).begin('lamp');
      k.box(0, 3.95, 0, 0.32, 0.5, 0.32, 63);
      k.end('lamp');
      paint(k, 0x1f2326, 0.55, 0.6);
      for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.box(sx * 0.165, 3.95, sz * 0.165, 0.035, 0.52, 0.035);
      k.cyl(0, 4.2, 0, 0.3, 0.05, 0.22, 4, false);
      k.sphere(0, 4.45, 0, 0.05, 6, 4);
      lampGlow(k, 0, 3.9, 0, 2.8, false, 0xffd9a0);
      return;
    }
    // modern LED street light, arm reaching +Z (over the road)
    galv(k);
    k.cyl(0, 0, 0, 0.17, 0.15, 0.5, 10, true);
    k.cyl(0, 0.5, 0, 0.1, 0.075, 7.4, 10, false);
    k.path([[0, 7.8, 0], [0, 8.15, 0.25], [0, 8.3, 0.8], [0, 8.32, 1.6]], 0.055, 6);
    darkMetal(k);
    k.box(0, 8.3, 1.9, 0.26, 0.11, 0.78);
    k.c(0xf5f1e6).m(0.2, 0, 1).begin('lamp');
    k.box(0, 8.235, 1.92, 0.2, 0.02, 0.6, 8);
    k.end('lamp');
    // access door + base plate
    paint(k, 0x8b9398, 0.5, 0.6);
    k.box(0, 1.0, 0.1, 0.08, 0.32, 0.01, 16);
    lampGlow(k, 0, 8.2, 1.9, 4.2, true, 0xfff0dc);
  },

  traffic_light(k, v) {
    const m = v === 1 ? -1 : 1; // arm direction (±X)
    const armL = 3.4;
    paint(k, 0x9ea4a8, 0.45, 0.6);
    k.cyl(0, 0, 0, 0.18, 0.15, 0.3, 10, true);
    k.cyl(0, 0.3, 0, 0.12, 0.1, 5.6, 10, true);
    k.tube(0, 5.25, 0, m * armL, 5.25, 0, 0.06, 6, true);
    k.tube(0, 4.75, 0, m * armL * 0.45, 5.22, 0, 0.035, 5);
    // car head (horizontal, Japanese order seen by drivers: green | yellow | red)
    const hx = m * (armL - 0.5);
    paint(k, 0x8e959a, 0.5, 0.5);
    k.rbox(hx, 4.98, 0, 1.3, 0.44, 0.24, 0.08, 2, true, true);
    k.c(0x15181a).m(0.6, 0.2);
    k.box(hx, 5.2, 0.121, 1.22, 0.38, 0.002, 16);
    const lens = [
      ['green', -0.4, 0x10d9a8],
      ['yellow', 0, 0xffb020],
      ['red', 0.4, 0xff2a1a],
    ];
    for (const [name, dx, col] of lens) {
      k.c(0x111416).m(0.4, 0.3);
      k.box(hx + dx, 5.35, 0.19, 0.34, 0.025, 0.14); // visor
      k.box(hx + dx + 0.16, 5.22, 0.19, 0.02, 0.24, 0.14, 3);
      k.box(hx + dx - 0.16, 5.22, 0.19, 0.02, 0.24, 0.14, 3);
      k.c(col).m(0.25, 0, 0).begin(name);
      k.at(hx + dx, 5.2, 0.125, 0);
      // lens disc facing +Z
      const P = k.parts[k.slot];
      const c = k._v(P, 0, 0, 0, 0, 0, 1, 0, 0);
      const n = 12;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        k._v(P, Math.cos(a) * 0.13, Math.sin(a) * 0.13, 0, 0, 0, 1, 0, 0);
      }
      for (let i = 0; i < n; i++) P.i.push(c, c + 1 + i, c + 1 + ((i + 1) % n));
      k.at();
      k.end(name);
    }
    // pedestrian head on the pole, facing ±X (across the crosswalk)
    paint(k, 0x8e959a, 0.5, 0.5);
    const px = m * 0.24;
    k.box(px, 2.95, 0, 0.26, 0.86, 0.36);
    k.c(0x111416).m(0.4, 0.3);
    k.box(px + m * 0.15, 3.36, 0, 0.1, 0.03, 0.34);
    k.box(px + m * 0.15, 2.95, 0, 0.1, 0.02, 0.34);
    for (const [name, y, col] of [['pedRed', 3.17, 0xff3020], ['pedGreen', 2.74, 0x18e0a0]]) {
      k.c(col).m(0.3, 0, 0).begin(name);
      if (m > 0) k.panelX(px + 0.135, y, 0, 0.3, 0.36);
      else k.panelX(px - 0.135, y, 0, 0.3, 0.36, null, true);
      k.end(name);
    }
    // push button box
    paint(k, 0xe8c23a, 0.5, 0.1);
    k.box(-m * 0.02, 1.2, 0.14, 0.14, 0.22, 0.08);
  },

  road_sign(k, v, A) {
    galv(k);
    if (v >= 100) {
      // street-name plate
      k.cyl(0, 0, 0, 0.04, 0.04, 3.2, 8, true);
      k.c(0xffffff).m(0.5, 0.1).s(SLOT.SIGN);
      const uv = A.uv('plate_' + (v - 100));
      k.panel(0, 2.85, 0.05, 1.3, 0.32, uv);
      k.panel(0, 2.85, -0.05, 1.3, 0.32, uv, true);
      k.s(SLOT.PAINT);
      paint(k, 0x7f868b, 0.5, 0.6);
      k.box(0, 2.85, 0, 1.34, 0.36, 0.09, 63 - 16 - 32);
      return;
    }
    const kinds = ['stop', 'speed30', 'speed40', 'speed50', 'speed60', 'noentry', 'noparking', 'crosswalk', 'oneway', 'slow', 'curve', 'school'];
    const kind = kinds[v % kinds.length];
    const H = kind === 'oneway' ? 2.6 : 2.75;
    k.cyl(0, 0, 0, 0.038, 0.038, H + 0.35, 8, true);
    const cell = 'sign_' + kind;
    const y = H;
    const z = 0.06;
    k.s(SLOT.SIGN).c(0xffffff).m(0.45, 0.05);
    if (kind === 'stop' || kind === 'slow') {
      // inverted triangle
      const sz = 0.42;
      const uv = A.uv(cell, 0);
      const pts = [[-sz, sz * 0.55], [0, -sz * 1.15], [sz, sz * 0.55]];
      const bounds = [-sz * 1.07, -sz * 1.22, sz * 1.07, sz * 0.62];
      k.at(0, y, 0);
      k.polyZ(pts, z, uv, bounds);
      k.s(SLOT.PAINT);
      paint(k, 0x9aa1a6, 0.5, 0.6);
      k.polyZ(pts, z - 0.012, null, bounds, true);
      k.at();
    } else if (kind === 'oneway') {
      k.panel(0, y, z, 0.8, 0.35, A.uv(cell));
      k.s(SLOT.PAINT);
      paint(k, 0x9aa1a6, 0.5, 0.6);
      k.box(0, y, 0.02, 0.82, 0.37, 0.06, 63 - 16);
    } else if (kind === 'crosswalk' || kind === 'curve' || kind === 'school') {
      k.panel(0, y, z, 0.62, 0.62, A.uv(cell));
      k.s(SLOT.PAINT);
      paint(k, 0x9aa1a6, 0.5, 0.6);
      k.box(0, y, 0.02, 0.64, 0.64, 0.06, 63 - 16);
    } else {
      // round sign: disc with the cell mapped
      const r = 0.3;
      const uv = A.uv(cell, 0);
      const pts = [];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU;
        pts.push([Math.cos(a) * r, y + Math.sin(a) * r]);
      }
      k.polyZ(pts, z, uv, [-r, y - r, r, y + r]);
      k.s(SLOT.PAINT);
      paint(k, 0x9aa1a6, 0.5, 0.6);
      k.polyZ(pts, z - 0.012, null, [-r, y - r, r, y + r], true);
    }
    k.s(SLOT.PAINT);
    galv(k);
    k.box(0, y + 0.18, -0.02, 0.1, 0.05, 0.08);
    k.box(0, y - 0.18, -0.02, 0.1, 0.05, 0.08);
  },

  utility_pole(k, v, A) {
    const rural = v === 3;
    const H = rural ? 9.5 : 11;
    if (rural) wood(k, 0x5a4330);
    else concrete(k, 0xb3afa6);
    k.cyl(0, 0, 0, rural ? 0.15 : 0.19, rural ? 0.11 : 0.12, H, 10, true);
    if (!rural && v !== 2) {
      // yellow / black guard sleeve
      for (let i = 0; i < 6; i++) {
        k.c(i % 2 ? 0x161616 : 0xf2c21b).m(0.6, 0);
        k.cyl(0, i * 0.3, 0, 0.205, 0.2, 0.3, 8, false);
      }
    }
    // pole plates (address / clinic ads)
    if (!rural) {
      k.s(SLOT.SIGN).c(0xffffff).m(0.5, 0);
      k.panel(0, 2.3, 0.19, 0.24, 1.0, A.uv('poleplate_' + (v & 1)));
      k.s(SLOT.PAINT);
    }
    // step bolts
    galv(k);
    for (let y = 2.6; y < H - 1.6; y += 0.62) {
      const a = y * 2.1;
      k.tube(0, y, 0, Math.cos(a) * 0.32, y, Math.sin(a) * 0.32, 0.012, 3);
    }
    // cross-arms with insulators (wire attach points at x = ±0.7, 0 / y = H - 0.6, H - 1.8)
    const arm = (y, w) => {
      galv(k);
      k.box(0, y, 0, w, 0.09, 0.09);
      k.tube(-w * 0.3, y - 0.05, 0, 0, y - 0.5, 0, 0.018, 3);
      k.tube(w * 0.3, y - 0.05, 0, 0, y - 0.5, 0, 0.018, 3);
      k.c(0xe9e6df).m(0.25, 0);
      for (const x of [-w * 0.45, 0, w * 0.45]) {
        k.cyl(x, y + 0.045, 0, 0.05, 0.035, 0.08, 6, false);
        k.cyl(x, y + 0.125, 0, 0.06, 0.03, 0.08, 6, true);
      }
    };
    arm(H - 0.6, 1.6);
    if (!rural) arm(H - 1.8, 1.4);
    // telecom cable bracket
    darkMetal(k);
    k.box(0, H - 3.6, 0.18, 0.12, 0.12, 0.3);
    if (v === 1) {
      // pole transformer
      paint(k, 0x8f979b, 0.55, 0.45);
      k.cyl(0.42, H - 3.4, 0, 0.27, 0.27, 0.95, 12, true, true);
      k.cyl(0.42, H - 2.4, 0, 0.29, 0.2, 0.08, 12, true);
      galv(k);
      k.box(0.2, H - 2.95, 0, 0.3, 0.06, 0.06);
      k.c(0x5c5c58).m(0.4, 0.2);
      k.cyl(0.32, H - 2.38, 0.08, 0.035, 0.03, 0.18, 6, true);
      k.cyl(0.52, H - 2.38, -0.08, 0.035, 0.03, 0.18, 6, true);
    }
    if (v === 2 || rural) {
      // small street lamp on the pole, facing +Z
      galv(k);
      k.path([[0, 5.6, 0.12], [0, 5.9, 0.6], [0, 5.95, 1.0]], 0.035, 5);
      paint(k, 0xe8e8e2, 0.5, 0.3);
      k.box(0, 5.9, 1.12, 0.22, 0.12, 0.42);
      k.c(0xfff4e0).m(0.2, 0, 0.8).begin('lamp');
      k.box(0, 5.83, 1.13, 0.16, 0.02, 0.32, 8);
      k.end('lamp');
      lampGlow(k, 0, 5.8, 1.1, 3.0, true, 0xf6f2ff);
    }
  },

  vending_machine(k, v, A) {
    const w = 1.0;
    const h = 1.83;
    const d = 0.72;
    const vend = [0xd9232e, 0x1e5fb4, 0xf0f0ea, 0x2f8a4e][v % 4];
    paint(k, vend, 0.4, 0.3);
    k.rbox(0, 0.06, 0, w, h - 0.06, d, 0.04, 1, true);
    rubber(k);
    k.box(0, 0.03, 0, w - 0.04, 0.06, d - 0.06);
    // printed front + display (emissive map) — slightly proud of the body
    k.s(SLOT.SIGN).c(0xffffff).m(0.25, 0.05);
    k.panel(0, 0.06 + (h - 0.06) / 2, d / 2 + 0.004, w - 0.04, h - 0.1, A.uv('vending_' + (v % 4)));
    k.s(SLOT.PAINT);
    // top lip
    paint(k, vend, 0.4, 0.3);
    k.box(0, h + 0.01, 0.03, w + 0.02, 0.04, d + 0.06);
    // side ad panel strip
    k.c(0xffffff).m(0.3, 0.1);
    k.box(w / 2 + 0.002, 1.05, 0, 0.004, 0.9, d - 0.14, 3);
  },

  post_box(k, v, A) {
    paint(k, 0xc8202a, 0.38, 0.3);
    k.cyl(0, 0.12, 0, 0.23, 0.23, 0.98, 14, false);
    k.sphere(0, 1.1, 0, 0.23, 14, 4, 0.55, Math.PI / 2);
    concrete(k, 0x8c8a84);
    k.box(0, 0.06, 0, 0.55, 0.12, 0.55);
    k.c(0x1a1a1a).m(0.5, 0.2);
    k.box(0, 0.92, 0.215, 0.24, 0.05, 0.04, 16);
    k.s(SLOT.SIGN).c(0xffffff).m(0.4, 0);
    k.at(0, 0, 0.232).panel(0, 0.62, 0, 0.24, 0.24, A.uv('post_label'));
    k.at().s(SLOT.PAINT);
  },

  bench(k, v) {
    const L = v === 1 ? 1.4 : 1.8;
    wood(k, 0x9a6b3e);
    for (let i = 0; i < 4; i++) k.box(0, 0.44, -0.2 + i * 0.13, L, 0.035, 0.1);
    for (let i = 0; i < 3; i++) k.box(0, 0.62 + i * 0.13, -0.32 - i * 0.03, L, 0.09, 0.03);
    paint(k, 0x24292c, 0.5, 0.6);
    for (const sx of [-1, 1]) {
      const x = sx * (L / 2 - 0.12);
      k.box(x, 0.21, 0.15, 0.05, 0.42, 0.05);
      k.box(x, 0.21, -0.28, 0.05, 0.42, 0.05);
      k.box(x, 0.41, -0.06, 0.05, 0.04, 0.52);
      k.tube(x, 0.42, -0.3, x, 0.95, -0.4, 0.025, 4);
      k.box(x, 0.62, 0.05, 0.05, 0.03, 0.4);
      k.box(x, 0.52, 0.22, 0.05, 0.2, 0.03);
    }
  },

  trash_bin(k, v, A) {
    if (v === 1) {
      // recycling box next to vending machines
      plastic(k, 0x2a64b8);
      k.rbox(0, 0, 0, 0.5, 0.86, 0.38, 0.05, 2, true);
      k.c(0x0c0c0c).m(0.6, 0);
      k.cyl(0, 0.62, 0.191, 0.075, 0.075, 0.003, 10, true);
      k.s(SLOT.SIGN).c(0xffffff).m(0.4, 0);
      k.panel(0, 0.42, 0.192, 0.4, 0.16, A.uv('recycle'));
      k.s(SLOT.PAINT);
      return;
    }
    if (v === 2) {
      // grey municipal plastic bin
      plastic(k, 0x7d8a84);
      k.cyl(0, 0, 0, 0.22, 0.27, 0.82, 14, false);
      k.sphere(0, 0.82, 0, 0.28, 14, 3, 0.35, Math.PI / 2);
      k.c(0x2a2d2b).m(0.6, 0);
      k.box(0, 0.86, 0.22, 0.24, 0.07, 0.06);
      return;
    }
    // round steel bin, dark green
    paint(k, 0x2d4a3a, 0.5, 0.5);
    k.cyl(0, 0.02, 0, 0.24, 0.26, 0.78, 14, false);
    k.c(0x1b1d1c).m(0.6, 0.3);
    k.cyl(0, 0, 0, 0.25, 0.25, 0.04, 14, false);
    galv(k);
    k.cyl(0, 0.8, 0, 0.27, 0.22, 0.08, 14, true);
    k.cyl(0, 0.88, 0, 0.06, 0.05, 0.05, 8, true);
  },

  garbage_bags(k, v) {
    const n = 3 + (v % 3);
    const cols = [0xa9bdcb, 0xe8ecef, 0xb9c8d4, 0xd8e2c0];
    for (let i = 0; i < n; i++) {
      const a = i * 2.2 + v;
      const r = 0.24 + ((i * 37) % 10) / 100;
      const x = Math.cos(a) * 0.32 * (i ? 1 : 0);
      const z = Math.sin(a) * 0.28 * (i ? 1 : 0);
      k.c(cols[(i + v) % cols.length]).m(0.32, 0);
      k.sphere(x, r * 0.7 + (i > 3 ? 0.3 : 0), z, r, 7, 4, 0.85);
      k.cyl(x, r * 1.4 + (i > 3 ? 0.3 : 0), z, 0.05, 0.02, 0.1, 5, true);
    }
    // green crow net draped over
    k.c(0x2f7a45).m(0.8, 0);
    k.sphere(0, 0.28, 0, 0.62, 10, 3, 0.75, Math.PI / 2.6);
  },

  hydrant(k, v) {
    const col = v === 1 ? 0xe3b21f : 0xc92a2a;
    paint(k, col, 0.42, 0.3);
    k.cyl(0, 0, 0, 0.17, 0.17, 0.1, 8, true);
    k.cyl(0, 0.1, 0, 0.13, 0.12, 0.62, 8, false);
    k.sphere(0, 0.72, 0, 0.13, 8, 3, 0.8, Math.PI / 2);
    k.cyl(0, 0.82, 0, 0.04, 0.03, 0.07, 5, true);
    for (const sx of [-1, 1]) {
      k.tube(0, 0.5, 0, sx * 0.2, 0.5, 0, 0.055, 6, false);
      k.c(0xb8b8b0).m(0.3, 0.9);
      k.cyl(sx * 0.21, 0.45, 0, 0.065, 0.065, 0.1, 6, true);
      paint(k, col, 0.42, 0.3);
    }
    k.tube(0, 0.42, 0, 0, 0.42, 0.18, 0.06, 6, true);
  },

  hydrant_sign(k, v, A) {
    galv(k);
    k.cyl(0, 0, 0, 0.035, 0.035, 2.4, 8, true);
    k.s(SLOT.SIGN).c(0xffffff).m(0.4, 0);
    k.panel(0, 1.9, 0.045, 0.24, 0.56, A.uv('hydrant_sign'));
    k.s(SLOT.PAINT);
    paint(k, 0xc92a2a, 0.5, 0.3);
    k.box(0, 1.9, 0.02, 0.26, 0.58, 0.04, 63 - 16);
  },

  bollard(k, v) {
    if (v === 1) {
      concrete(k, 0xb8b4aa);
      k.cyl(0, 0, 0, 0.16, 0.14, 0.55, 8, false);
      k.sphere(0, 0.55, 0, 0.14, 8, 2, 0.6, Math.PI / 2);
      return;
    }
    if (v === 2) {
      // U-shaped car stop (車止め), yellow / black
      const pts = [[-0.55, 0, 0], [-0.55, 0.62, 0], [-0.45, 0.78, 0], [0.45, 0.78, 0], [0.55, 0.62, 0], [0.55, 0, 0]];
      for (let i = 0; i < pts.length - 1; i++) {
        k.c(i % 2 ? 0x161616 : 0xf2c21b).m(0.45, 0.3);
        k.tube(pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2], 0.035, 6);
      }
      return;
    }
    galv(k);
    k.cyl(0, 0, 0, 0.065, 0.065, 0.82, 7, false);
    k.sphere(0, 0.82, 0, 0.065, 7, 2, 0.7, Math.PI / 2);
    k.c(0xf2c21b).m(0.4, 0.1);
    k.cyl(0, 0.62, 0, 0.068, 0.068, 0.08, 7, false);
  },

  guard_rail(k, v) {
    if (v === 1) {
      // W-beam road guardrail (4 m) on posts, white
      paint(k, 0xe9e9e4, 0.4, 0.4);
      for (const x of [-1.5, 0.5]) k.cyl(x, 0, -0.06, 0.06, 0.06, 0.72, 8, true);
      k.box(0, 0.6, 0.06, 4.0, 0.1, 0.04);
      k.box(0, 0.48, 0.08, 4.0, 0.12, 0.03);
      k.box(0, 0.36, 0.06, 4.0, 0.1, 0.04);
      return;
    }
    // pedestrian guard fence, white pipes (3 m)
    paint(k, 0xf0f0ea, 0.4, 0.35);
    for (const x of [-1.45, 1.45]) k.cyl(x, 0, 0, 0.035, 0.035, 0.85, 6, true);
    k.tube(-1.5, 0.82, 0, 1.5, 0.82, 0, 0.032, 5);
    k.tube(-1.5, 0.3, 0, 1.5, 0.3, 0, 0.025, 4);
    for (let x = -1.2; x < 1.25; x += 0.4) k.box(x, 0.56, 0, 0.022, 0.52, 0.022, 51);
  },

  traffic_cone(k) {
    const prof = [[0.16, 0.04], [0.035, 0.7]];
    k.c(0x1a1a1a).m(0.8, 0);
    k.box(0, 0.02, 0, 0.38, 0.04, 0.38, 63 - 8);
    const bands = [[0.04, 0.2, 0xe8401c], [0.2, 0.36, 0xf5f5f0], [0.36, 0.5, 0xe8401c], [0.5, 0.62, 0xf5f5f0], [0.62, 0.7, 0xe8401c]];
    for (const [y0, y1, col] of bands) {
      const t0 = (y0 - 0.04) / 0.66;
      const t1 = (y1 - 0.04) / 0.66;
      const r0 = prof[0][0] + (prof[1][0] - prof[0][0]) * t0;
      const r1 = prof[0][0] + (prof[1][0] - prof[0][0]) * t1;
      k.c(col).m(0.5, 0);
      k.cyl(0, y0, 0, r0, r1, y1 - y0, 12, y1 >= 0.7);
    }
  },

  barrier(k, v) {
    if (v === 1) {
      // water-filled plastic barrier (1.2 m), red / white alternating per placement
      plastic(k, 0xd8352a);
      k.rbox(0, 0, 0, 1.2, 0.62, 0.42, 0.12, 2, false);
      k.rbox(0, 0.62, 0, 1.1, 0.2, 0.26, 0.1, 2, true);
      k.c(0x222222).m(0.6, 0);
      k.cyl(-0.3, 0.82, 0, 0.05, 0.05, 0.02, 8, true);
      return;
    }
    if (v === 2) {
      // concrete jersey barrier (2 m)
      concrete(k, 0xc2bdb2);
      const prof = [[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.14, 0.3], [0.08, 0.8], [-0.08, 0.8], [-0.14, 0.3], [-0.3, 0.08]];
      // extrude the profile along X
      for (let i = 0; i < prof.length; i++) {
        const a = prof[i];
        const b = prof[(i + 1) % prof.length];
        k.quad(-1, a[1], a[0], -1, b[1], b[0], 1, b[1], b[0], 1, a[1], a[0]);
      }
      const P = k.parts[SLOT.PAINT];
      for (const sx of [-1, 1]) {
        const base = P.count;
        for (const q of prof) k._v(P, sx, q[1], q[0], sx, 0, 0, q[0], q[1]);
        for (let i = 1; i < prof.length - 1; i++) {
          if (sx > 0) P.i.push(base, base + i, base + i + 1);
          else P.i.push(base, base + i + 1, base + i);
        }
      }
      return;
    }
    // A-frame barricade with striped board
    paint(k, 0xe8e8e2, 0.5, 0.2);
    for (const sx of [-0.55, 0.55]) {
      k.tube(sx, 0, 0.25, sx, 1.0, 0.02, 0.025, 5);
      k.tube(sx, 0, -0.25, sx, 1.0, -0.02, 0.025, 5);
    }
    for (let i = 0; i < 6; i++) {
      k.c(i % 2 ? 0xf5f5f0 : 0xe8401c).m(0.5, 0);
      k.box(-0.6 + 0.1 + i * 0.2, 0.86, 0.05, 0.2, 0.2, 0.025);
    }
    k.c(0xf2c21b).m(0.3, 0, 0);
    k.box(0, 1.03, 0.05, 0.12, 0.08, 0.06);
  },

  construction_fence(k, v, A) {
    galv(k);
    k.box(-0.95, 1.0, 0, 0.05, 2.0, 0.05);
    k.box(0.95, 1.0, 0, 0.05, 2.0, 0.05);
    k.box(0, 1.98, 0, 1.95, 0.05, 0.05);
    k.box(0, 0.06, 0, 1.95, 0.05, 0.05);
    if (v === 1) {
      k.s(SLOT.SIGN).c(0xffffff).m(0.6, 0);
      k.panel(0, 1.05, 0.03, 1.4, 1.4, A.uv('construction'));
      k.s(SLOT.PAINT);
      k.c(0xf2f2ee).m(0.7, 0);
      k.box(0, 1.02, 0, 1.88, 1.88, 0.02, 63 - 16);
    } else {
      // white / blue sheet panel
      k.c(0xf2f2ee).m(0.7, 0);
      k.box(0, 1.25, 0, 1.88, 1.42, 0.02);
      k.c(0x2a5fa8).m(0.6, 0);
      k.box(0, 0.32, 0, 1.88, 0.42, 0.022);
    }
    concrete(k, 0x9a968e);
    k.box(-0.95, 0.07, 0, 0.3, 0.14, 0.5);
    k.box(0.95, 0.07, 0, 0.3, 0.14, 0.5);
  },

  bus_shelter(k, v, A) {
    galv(k);
    for (const x of [-1.6, 1.6]) {
      k.box(x, 1.2, -0.55, 0.08, 2.4, 0.08);
      k.box(x, 1.2, 0.45, 0.06, 2.4, 0.06);
    }
    paint(k, 0x3b4a57, 0.45, 0.5);
    k.box(0, 2.47, -0.05, 3.5, 0.1, 1.5);
    k.c(0xd0d4d8).m(0.4, 0.4);
    k.box(0, 2.42, -0.05, 3.44, 0.02, 1.44, 8);
    // glass back wall
    k.s(SLOT.GLASS).c(0xffffff).m(0.1, 0);
    k.box(0, 1.35, -0.55, 3.1, 1.9, 0.02, 48);
    k.s(SLOT.SIGN).c(0xffffff).m(0.3, 0);
    k.panelX(1.62, 1.35, -0.05, 0.9, 1.35, A.uv('shelter_ad'));
    k.panelX(1.58, 1.35, -0.05, 0.9, 1.35, A.uv('shelter_ad'), true);
    k.panel(-0.8, 2.2, -0.53, 0.9, 0.38, A.uv('map'));
    k.s(SLOT.PAINT);
    galv(k);
    k.box(1.6, 1.35, -0.05, 0.06, 1.45, 1.0);
    // bench
    wood(k, 0x9a6b3e);
    k.box(-0.4, 0.46, -0.32, 2.2, 0.05, 0.36);
    galv(k);
    k.box(-1.3, 0.23, -0.32, 0.05, 0.46, 0.3);
    k.box(0.5, 0.23, -0.32, 0.05, 0.46, 0.3);
    // bus stop sign post at the kerb end
    k.cyl(-2.1, 0, 0.6, 0.05, 0.05, 2.5, 8, true);
    k.s(SLOT.SIGN).c(0xffffff).m(0.4, 0);
    k.panel(-2.1, 2.55, 0.66, 0.5, 0.5, A.uv('bus_sign'));
    k.panel(-2.1, 2.55, 0.54, 0.5, 0.5, A.uv('bus_sign'), true);
    k.s(SLOT.PAINT);
    k.c(0xfafafa).m(0.5, 0);
    k.box(-2.1, 1.45, 0.66, 0.36, 0.5, 0.06);
    k.c(0xfff4dc).m(0.3, 0, 0.6).begin('lamp');
    k.box(0, 2.405, 0.4, 2.4, 0.02, 0.12, 8);
    k.end('lamp');
    lampGlow(k, 0, 2.4, 0, 2.4, false, 0xeef4ff);
  },

  phone_booth(k, v, A) {
    const w = 0.92;
    paint(k, 0x2f8a4e, 0.45, 0.4);
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.box((sx * w) / 2, 1.08, (sz * w) / 2, 0.06, 2.16, 0.06);
    k.box(0, 2.2, 0, w + 0.1, 0.12, w + 0.1);
    k.box(0, 0.05, 0, w + 0.06, 0.1, w + 0.06);
    k.s(SLOT.SIGN).c(0xffffff).m(0.4, 0);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      k.at(0, 0, 0, a).panel(0, 2.33, w / 2 + 0.06, 0.8, 0.22, A.uv('phone_sign'));
    }
    k.at();
    k.s(SLOT.PAINT);
    paint(k, 0x2f8a4e, 0.45, 0.4);
    k.box(0, 2.33, 0, w + 0.1, 0.24, w + 0.1, 4);
    k.s(SLOT.GLASS).c(0xffffff).m(0.1, 0);
    k.box(0, 1.15, 0, w - 0.02, 1.9, w - 0.02, 1 | 2 | 16 | 32);
    k.s(SLOT.PAINT);
    // phone + shelf
    k.c(0x6fb86a).m(0.4, 0);
    k.box(0, 1.35, -w / 2 + 0.16, 0.26, 0.36, 0.2);
    k.c(0x1a1a1a).m(0.5, 0);
    k.box(-0.09, 1.42, -w / 2 + 0.27, 0.05, 0.2, 0.05);
    galv(k);
    k.box(0, 1.0, -w / 2 + 0.16, 0.6, 0.03, 0.3);
    k.c(0xfff6e6).m(0.3, 0, 0.7).begin('lamp');
    k.box(0, 2.13, 0, 0.4, 0.02, 0.4, 8);
    k.end('lamp');
  },

  bicycle(k, v) {
    const cols = [0xc0c4c8, 0x2a2d30, 0xd04a5a, 0x3a6ea8, 0xe8e2d0, 0x6a8a4a];
    const fr = cols[v % cols.length];
    const r = 0.33;
    rubber(k);
    ring(k, 0, r, 0.52, r, 0.022);
    ring(k, 0, r, -0.52, r, 0.022);
    galv(k);
    k.tube(0, r, 0.52, 0, r, -0.52, 0.006, 3);
    paint(k, fr, 0.35, 0.5);
    // step-through city frame
    k.path([[0, r, -0.52], [0, 0.4, -0.1], [0, 0.82, -0.22]], 0.022, 5);
    k.path([[0, 0.4, -0.1], [0, 0.42, 0.25], [0, 0.82, 0.38]], 0.024, 5);
    k.tube(0, r, 0.52, 0, 0.88, 0.4, 0.02, 5);
    k.tube(0, r, -0.52, 0, 0.62, -0.25, 0.016, 4);
    // fenders
    k.c(0xd8dcdf).m(0.3, 0.8);
    k.path([[0, r + 0.25, 0.32], [0, r + 0.36, 0.52], [0, r + 0.25, 0.72]], 0.03, 3);
    k.path([[0, r + 0.25, -0.32], [0, r + 0.36, -0.52], [0, r + 0.25, -0.72]], 0.03, 3);
    // handlebar, saddle, basket
    darkMetal(k);
    k.tube(-0.28, 0.98, 0.36, 0.28, 0.98, 0.36, 0.014, 4);
    k.c(0x221f1c).m(0.6, 0);
    k.box(0, 0.86, -0.25, 0.14, 0.06, 0.26);
    k.c(0x9aa0a4).m(0.4, 0.6);
    k.box(0, 0.88, 0.62, 0.34, 0.24, 0.3, 1 | 2 | 16 | 32);
    k.box(0, 0.77, 0.62, 0.32, 0.02, 0.28, 4);
    // kickstand
    k.tube(0, 0.2, -0.3, 0.08, 0, -0.36, 0.01, 3);
  },

  bicycle_rack(k) {
    galv(k);
    k.box(0, 0.03, 0, 3.0, 0.06, 0.1);
    for (let i = 0; i < 6; i++) {
      const x = -1.25 + i * 0.5;
      k.path([[x, 0.05, -0.12], [x, 0.32, -0.12], [x, 0.32, 0.12], [x, 0.05, 0.12]], 0.014, 4);
    }
  },

  planter(k, v) {
    if (v === 1) {
      concrete(k, 0xc8c0b0);
      k.lathe(0, 0, [[0.3, 0], [0.42, 0.5], [0.44, 0.56], [0.38, 0.56]], 14);
      k.c(0x2f5a2a).m(0.85, 0);
      k.sphere(0, 0.6, 0, 0.42, 9, 4, 0.75);
      k.c(0xe04a7a).m(0.6, 0);
      for (let i = 0; i < 6; i++) k.sphere(Math.cos(i) * 0.25, 0.88, Math.sin(i * 1.7) * 0.25, 0.06, 5, 3);
      return;
    }
    concrete(k, 0xb5aea2);
    k.box(0, 0.25, 0, 1.4, 0.5, 0.55);
    k.c(0x3d2b1e).m(0.95, 0);
    k.box(0, 0.5, 0, 1.3, 0.02, 0.45, 4);
    k.c(0x3a6a30).m(0.85, 0);
    for (let i = 0; i < 4; i++) k.sphere(-0.48 + i * 0.32, 0.62, 0, 0.24, 7, 4, 0.8);
  },

  parking_meter(k, v, A) {
    galv(k);
    k.cyl(0, 0, 0, 0.05, 0.05, 1.0, 8, true);
    paint(k, 0x5a646c, 0.45, 0.5);
    k.rbox(0, 1.0, 0, 0.28, 0.42, 0.2, 0.05, 2, true, true);
    k.s(SLOT.SIGN).c(0xffffff).m(0.3, 0);
    k.panel(0, 1.21, 0.101, 0.24, 0.3, A.uv('meter'));
    k.s(SLOT.PAINT);
  },

  a_board(k, v, A) {
    wood(k, 0x6b4a2c);
    const H = 1.0;
    const tilt = 0.17;
    for (const sz of [1, -1]) {
      k.tube(-0.3, 0, sz * 0.24, -0.3, H, sz * 0.03, 0.02, 4);
      k.tube(0.3, 0, sz * 0.24, 0.3, H, sz * 0.03, 0.02, 4);
    }
    k.s(SLOT.SIGN).c(0xffffff).m(0.7, 0);
    const uv = A.uv('aboard_' + (v % 4));
    // front board leaning back
    const y0 = 0.12, y1 = 0.98;
    const z0 = 0.24 - (0.21 * y0) / H + 0.015, z1 = 0.24 - (0.21 * y1) / H + 0.015;
    k.quad(-0.28, y0, z0, 0.28, y0, z0, 0.28, y1, z1, -0.28, y1, z1, uv[0], uv[1], uv[2], uv[3]);
    k.quad(0.28, y0, -z0, -0.28, y0, -z0, -0.28, y1, -z1, 0.28, y1, -z1, uv[0], uv[1], uv[2], uv[3]);
    k.s(SLOT.PAINT);
    void tilt;
  },

  newspaper_stand(k, v, A) {
    paint(k, 0x2a5fa8, 0.45, 0.4);
    k.box(0, 0.75, 0, 0.9, 0.7, 0.4);
    galv(k);
    for (const sx of [-0.4, 0.4]) {
      k.box(sx, 0.2, 0.15, 0.04, 0.4, 0.04);
      k.box(sx, 0.2, -0.15, 0.04, 0.4, 0.04);
    }
    k.s(SLOT.SIGN).c(0xffffff).m(0.6, 0);
    k.panel(0, 0.75, 0.205, 0.86, 0.64, A.uv('newspaper'));
    k.s(SLOT.PAINT);
    paint(k, 0x2a5fa8, 0.45, 0.4);
    k.box(0, 1.14, -0.02, 0.96, 0.06, 0.48);
  },

  crate(k, v) {
    const s = v === 1 ? 0.6 : 0.8;
    wood(k, 0xb08654);
    k.box(0, s / 2, 0, s - 0.04, s - 0.04, s - 0.04);
    wood(k, 0x8f6a3e);
    const e = 0.06;
    for (const y of [e / 2, s - e / 2]) {
      k.box(0, y, s / 2 - e / 2, s, e, e);
      k.box(0, y, -s / 2 + e / 2, s, e, e);
      k.box(s / 2 - e / 2, y, 0, e, e, s);
      k.box(-s / 2 + e / 2, y, 0, e, e, s);
    }
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.box((sx * (s - e)) / 2, s / 2, (sz * (s - e)) / 2, e, s, e);
    k.tube(-s / 2, 0.04, s / 2 + 0.005, s / 2, s - 0.04, s / 2 + 0.005, 0.025, 3);
  },

  pallet(k, v) {
    wood(k, 0xb59466);
    const n = 1 + (v % 3);
    for (let l = 0; l < n; l++) {
      const y = l * 0.145;
      for (const x of [-0.55, 0, 0.55]) k.box(x, y + 0.05, 0, 0.1, 0.09, 1.0);
      for (let i = 0; i < 7; i++) k.box(0, y + 0.115, -0.45 + i * 0.15, 1.2, 0.025, 0.1);
    }
  },

  barrel(k, v) {
    const cols = [0x2a5fa8, 0x3d7a4b, 0x7a4e2a, 0x6a6e70];
    paint(k, cols[v % cols.length], 0.55, 0.45);
    k.cyl(0, 0, 0, 0.29, 0.29, 0.88, 14, true);
    for (const y of [0.0, 0.3, 0.58, 0.86]) {
      k.c(0x3a3c3e).m(0.5, 0.6);
      k.cyl(0, y, 0, 0.3, 0.3, 0.025, 14, false);
    }
    k.c(0x8a8c8e).m(0.4, 0.7);
    k.cyl(0.14, 0.88, 0, 0.04, 0.04, 0.015, 8, true);
  },

  explosive_barrel(k, v, A) {
    paint(k, 0xc8231e, 0.45, 0.35);
    k.cyl(0, 0, 0, 0.29, 0.29, 0.88, 14, true);
    for (const y of [0.0, 0.3, 0.58, 0.86]) {
      k.c(0x2a2a2a).m(0.5, 0.6);
      k.cyl(0, y, 0, 0.3, 0.3, 0.025, 14, false);
    }
    k.c(0xf2c21b).m(0.5, 0);
    k.cyl(0, 0.72, 0, 0.297, 0.297, 0.05, 14, false);
    k.s(SLOT.SIGN).c(0xffffff).m(0.5, 0);
    k.at(0, 0, 0.296).panel(0, 0.44, 0, 0.26, 0.26, A.uv('danger'));
    k.at(0, 0, -0.296, Math.PI).panel(0, 0.44, 0, 0.26, 0.26, A.uv('danger'));
    k.at().s(SLOT.PAINT);
  },

  gas_canister(k, v, A) {
    const col = v === 1 ? 0xe8e8e4 : 0x8a9096;
    paint(k, col, 0.4, 0.5);
    k.cyl(0, 0.05, 0, 0.17, 0.17, 0.95, 14, false);
    k.sphere(0, 1.0, 0, 0.17, 14, 4, 0.6, Math.PI / 2);
    k.c(0x2a2d30).m(0.5, 0.6);
    k.cyl(0, 0, 0, 0.18, 0.18, 0.08, 14, false);
    k.c(0xc79a2e).m(0.3, 0.9);
    k.cyl(0, 1.08, 0, 0.04, 0.03, 0.1, 8, true);
    k.c(0x3a3c3e).m(0.5, 0.6);
    k.cyl(0, 1.14, 0, 0.09, 0.09, 0.08, 10, true);
    k.s(SLOT.SIGN).c(0xffffff).m(0.5, 0);
    k.at(0, 0, 0.172).panel(0, 0.6, 0, 0.18, 0.18, A.uv('danger'));
    k.at().s(SLOT.PAINT);
  },

  container(k, v, A) {
    const L = v >= 4 ? 12.19 : 6.06;
    const W = 2.44;
    const H = 2.59;
    const ci = v % 4;
    const cols = [0xb3462f, 0x2b6a8f, 0x3d7a4b, 0xc89a2b];
    k.s(SLOT.SIGN).c(0xffffff).m(0.6, 0.35);
    const uv = L > 8 ? A.uv('container_' + ci) : A.sub('container_' + ci, 0, 0, 0.55, 1);
    // sides along Z (length), container frame: x = width
    k.panelX(W / 2, H / 2, 0, L, H, uv);
    k.panelX(-W / 2, H / 2, 0, L, H, uv, true);
    k.s(SLOT.PAINT);
    paint(k, cols[ci], 0.6, 0.35);
    k.box(0, H / 2, 0, W - 0.01, H - 0.01, L, 4 | 16 | 32);
    // door bars on the front end
    darkMetal(k);
    for (const x of [-0.75, -0.35, 0.35, 0.75]) k.box(x, H / 2, L / 2 + 0.03, 0.04, H - 0.2, 0.04);
    // corner castings
    k.c(0x2a2c2e).m(0.6, 0.5);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0.09, H - 0.09]) k.box((sx * (W - 0.16)) / 2, y, (sz * (L - 0.16)) / 2, 0.18, 0.18, 0.18);
  },

  dumpster(k, v) {
    const col = v === 1 ? 0x2a5fa8 : 0x2f6a3d;
    paint(k, col, 0.55, 0.45);
    k.box(0, 0.62, 0, 1.8, 0.9, 1.1);
    k.box(0, 1.08, 0.08, 1.84, 0.05, 1.2, 4 | 16 | 32);
    k.c(0x1e1e1e).m(0.6, 0.2);
    k.box(-0.46, 1.13, 0.06, 0.88, 0.05, 1.16);
    k.box(0.46, 1.13, 0.06, 0.88, 0.05, 1.16);
    rubber(k);
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.cyl(sx * 0.72, 0, sz * 0.4, 0.08, 0.08, 0.17, 8, true);
    darkMetal(k);
    k.box(0, 0.4, 0.57, 1.6, 0.06, 0.06);
  },

  ac_unit(k) {
    paint(k, 0xe8e8e2, 0.5, 0.2);
    k.rbox(0, 0.08, 0, 0.8, 0.58, 0.29, 0.03, 1, true);
    k.c(0x6c6e70).m(0.5, 0.4);
    k.box(0, 0.04, 0, 0.6, 0.08, 0.22);
    k.c(0x1f2022).m(0.7, 0.2);
    k.panel(-0.1, 0.37, 0.147, 0.42, 0.42);
    k.c(0x7a7c7e).m(0.4, 0.6);
    for (let i = 0; i < 5; i++) k.box(-0.1, 0.2 + i * 0.085, 0.152, 0.42, 0.012, 0.01);
    k.c(0xd8d8d2).m(0.4, 0.2);
    k.tube(0.33, 0.3, -0.12, 0.33, 0.3, -0.5, 0.02, 5);
    k.tube(0.36, 0.22, -0.12, 0.36, 0.22, -0.5, 0.015, 5);
  },

  picnic_table(k) {
    wood(k, 0x8a6038);
    for (let i = 0; i < 4; i++) k.box(0, 0.74, -0.33 + i * 0.22, 1.8, 0.04, 0.2);
    for (const sz of [-1, 1]) for (let i = 0; i < 2; i++) k.box(0, 0.44, sz * (0.62 + i * 0.13), 1.8, 0.035, 0.12);
    wood(k, 0x6a4a2c);
    for (const sx of [-0.7, 0.7]) {
      k.tube(sx, 0, -0.7, sx, 0.74, 0.1, 0.04, 4);
      k.tube(sx, 0, 0.7, sx, 0.74, -0.1, 0.04, 4);
      k.box(sx, 0.4, 0, 0.06, 0.06, 1.55);
    }
  },

  swing(k) {
    paint(k, 0x2a7ac0, 0.45, 0.4);
    for (const sx of [-1.4, 1.4]) {
      k.tube(sx, 0, -0.8, sx, 2.3, 0, 0.05, 6);
      k.tube(sx, 0, 0.8, sx, 2.3, 0, 0.05, 6);
    }
    k.tube(-1.5, 2.3, 0, 1.5, 2.3, 0, 0.055, 6);
    for (const sx of [-0.6, 0.6]) {
      galv(k);
      k.tube(sx - 0.2, 2.28, 0, sx - 0.2, 0.5, 0, 0.008, 3);
      k.tube(sx + 0.2, 2.28, 0, sx + 0.2, 0.5, 0, 0.008, 3);
      k.c(0xe8a020).m(0.5, 0);
      k.box(sx, 0.48, 0, 0.46, 0.04, 0.2);
    }
  },

  slide(k) {
    paint(k, 0xe0433a, 0.4, 0.3);
    for (const sx of [-0.3, 0.3]) {
      k.box(sx, 0.9, -1.0, 0.06, 1.8, 0.06);
      k.box(sx, 0.9, -0.4, 0.06, 1.8, 0.06);
    }
    k.c(0xf2c21b).m(0.5, 0);
    k.box(0, 1.5, -0.7, 0.66, 0.06, 0.66);
    for (let i = 0; i < 5; i++) k.box(0, 0.3 + i * 0.28, -1.05, 0.56, 0.04, 0.06);
    galv(k);
    // chute
    const pts = [[-0.4, 1.5], [0.2, 1.3], [1.6, 0.35], [2.0, 0.3]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [z0, y0] = pts[i];
      const [z1, y1] = pts[i + 1];
      k.quad(-0.25, y0, z0, 0.25, y0, z0, 0.25, y1, z1, -0.25, y1, z1);
      k.quad(0.25, y0, z0, -0.25, y0, z0, -0.25, y1, z1, 0.25, y1, z1);
      k.c(0x2a7ac0).m(0.4, 0.3);
      k.tube(-0.27, y0 + 0.12, z0, -0.27, y1 + 0.12, z1, 0.03, 4);
      k.tube(0.27, y0 + 0.12, z0, 0.27, y1 + 0.12, z1, 0.03, 4);
      galv(k);
    }
  },

  drinking_fountain(k) {
    concrete(k, 0xc0bab0);
    k.cyl(0, 0, 0, 0.2, 0.16, 0.8, 12, false);
    k.cyl(0, 0.8, 0, 0.32, 0.3, 0.12, 14, true);
    k.c(0x9aa4aa).m(0.15, 0.2);
    k.cyl(0, 0.9, 0, 0.26, 0.26, 0.022, 14, true);
    k.c(0xd8dcdf).m(0.2, 0.95);
    k.tube(0, 0.92, 0, 0, 1.02, 0.08, 0.018, 5, true);
  },

  fountain(k, v) {
    // round granite basin with a rolled rim, water surface, tiered centre column (v 1 smaller)
    const R = v === 1 ? 2.2 : 3.1;
    concrete(k, 0xb9b2a6);
    k.lathe(0, 0, [[R, 0], [R + 0.06, 0.04], [R + 0.06, 0.46], [R - 0.02, 0.56], [R - 0.3, 0.56], [R - 0.34, 0.5], [R - 0.34, 0.12]], 28);
    k.c(0x4f5a5e).m(0.9, 0);
    k.cyl(0, 0.1, 0, R - 0.34, R - 0.34, 0.02, 28, true);
    concrete(k, 0xc4beb2);
    k.lathe(0, 0, [[0.42, 0], [0.38, 0.2], [0.24, 0.32], [0.2, 0.9], [0.24, 1.0]], 14, 0.12);
    k.lathe(0, 0, [[0.24, 1.0], [0.95, 1.05], [1.0, 1.14], [0.92, 1.2], [0.2, 1.24]], 18, 0.12);
    k.lathe(0, 0, [[0.16, 1.24], [0.13, 1.8], [0.5, 1.84], [0.52, 1.92], [0.46, 1.96], [0.1, 1.98]], 12, 0.12);
    k.sphere(0, 2.18, 0, 0.12, 10, 5);
    // water: basin pool + upper bowl (glass slot, tinted)
    k.s(SLOT.GLASS).c(0x3f7f95).m(0.05, 0);
    k.cyl(0, 0.38, 0, R - 0.35, R - 0.35, 0.01, 28, true);
    k.cyl(0, 1.3, 0, 0.9, 0.9, 0.01, 18, true);
    k.s(SLOT.PAINT);
  },

  flag(k, v, A) {
    // flagpole with a waving flag (CLOTH slot: vertex colour r = flex weight)
    galv(k);
    k.cyl(0, 0, 0, 0.2, 0.18, 0.24, 10, true);
    k.cyl(0, 0.24, 0, 0.06, 0.04, 7.8, 8, false);
    k.c(0xd8b440).m(0.3, 0.9);
    k.sphere(0, 8.1, 0, 0.07, 8, 4);
    k.s(SLOT.CLOTH);
    const uv = A.uv('flag_' + (v % 3));
    const P = k.parts[SLOT.CLOTH];
    const cols = 6;
    const rows = 3;
    const W = 1.8;
    const H = 1.2;
    const y0 = 6.75;
    for (const face of [1, -1]) {
      const base = P.count;
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
          const fx = i / cols;
          const fy = j / rows;
          k.col[0] = Math.round(Math.min(1, fx * 1.1) * 255);
          k.col[1] = 255;
          k.col[2] = 255;
          k._v(P, 0.05 + fx * W, y0 + fy * H, face * 0.004, 0, 0, face, face > 0 ? uv[0] + fx * (uv[2] - uv[0]) : uv[2] - fx * (uv[2] - uv[0]), uv[1] + fy * (uv[3] - uv[1]));
        }
      }
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const a = base + j * (cols + 1) + i;
          if (face > 0) P.i.push(a, a + 1, a + cols + 2, a, a + cols + 2, a + cols + 1);
          else P.i.push(a, a + cols + 2, a + 1, a, a + cols + 1, a + cols + 2);
        }
      }
    }
    k.s(SLOT.PAINT);
  },

  beach_umbrella(k, v) {
    const cols = [[0xff3d71, 0xf8f8f2], [0x2de2e6, 0xf8f8f2], [0xffd23f, 0x2a7ac0], [0x3d9a5a, 0xf8f8f2]][v % 4];
    k.c(0xe8e2d2).m(0.4, 0.2);
    k.cyl(0, 0, 0, 0.025, 0.025, 2.3, 6, true);
    const n = 8;
    const R = 1.25;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * TAU;
      const a1 = ((i + 1) / n) * TAU;
      k.c(cols[i % 2]).m(0.7, 0);
      const P = k.parts[SLOT.PAINT];
      const b = P.count;
      const yt = 2.35;
      const yr = 1.95;
      k._v(P, 0, yt, 0, 0, 1, 0, 0, 0);
      const nx0 = Math.cos(a0) * 0.3, nz0 = Math.sin(a0) * 0.3;
      const nx1 = Math.cos(a1) * 0.3, nz1 = Math.sin(a1) * 0.3;
      k._v(P, Math.cos(a0) * R, yr, Math.sin(a0) * R, nx0, 1, nz0, 0, 0);
      k._v(P, Math.cos(a1) * R, yr, Math.sin(a1) * R, nx1, 1, nz1, 0, 0);
      P.i.push(b, b + 2, b + 1, b, b + 1, b + 2);
    }
  },

  sunbed(k) {
    plastic(k, 0xf2f2ee);
    k.box(0, 0.32, 0.2, 0.62, 0.05, 1.3);
    k.quad(-0.31, 0.34, -0.45, 0.31, 0.34, -0.45, 0.31, 0.8, -0.85, -0.31, 0.8, -0.85);
    k.quad(0.31, 0.32, -0.45, -0.31, 0.32, -0.45, -0.31, 0.78, -0.85, 0.31, 0.78, -0.85);
    for (const [sx, sz] of [[1, 0.8], [-1, 0.8], [1, -0.4], [-1, -0.4]]) k.box(sx * 0.27, 0.15, sz, 0.05, 0.3, 0.05);
    k.c(0x2de2e6).m(0.8, 0);
    k.box(0, 0.36, 0.2, 0.56, 0.03, 1.2, 4);
  },

  beach_ball(k) {
    const cols = [0xff3d71, 0xf8f8f2, 0x2de2e6, 0xffd23f, 0xf8f8f2, 0x3d9a5a];
    for (let i = 0; i < 6; i++) {
      k.c(cols[i]).m(0.35, 0);
      const P = k.parts[SLOT.PAINT];
      const base = P.count;
      const r = 0.2;
      const a0 = (i / 6) * TAU;
      const a1 = ((i + 1) / 6) * TAU;
      for (let j = 0; j <= 6; j++) {
        const t = (j / 6) * Math.PI;
        for (const a of [a0, a1]) {
          const nx = Math.sin(t) * Math.cos(a), ny = Math.cos(t), nz = Math.sin(t) * Math.sin(a);
          k._v(P, nx * r, 0.2 + ny * r, nz * r, nx, ny, nz, 0, 0);
        }
      }
      for (let j = 0; j < 6; j++) {
        const a = base + j * 2;
        P.i.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    }
  },

  buoy(k, v) {
    const col = v === 1 ? 0xf2c21b : 0xd8352a;
    paint(k, col, 0.4, 0.2);
    k.sphere(0, 0.25, 0, 0.45, 12, 6, 0.75);
    k.c(0xf2f2ee).m(0.4, 0.2);
    k.cyl(0, 0.5, 0, 0.12, 0.08, 0.6, 8, true);
    k.c(0xffe0a0).m(0.3, 0, 0.9).begin('lamp');
    k.sphere(0, 1.15, 0, 0.07, 6, 4);
    k.end('lamp');
  },

  hay_bale(k, v) {
    const col = v === 1 ? 0xf0f0ea : 0xd8b55a;
    k.c(col).m(v === 1 ? 0.45 : 0.95, 0);
    // lying cylinder along X
    const P = k.parts[SLOT.PAINT];
    const r = 0.62;
    const L = 1.2;
    const seg = 14;
    const base = P.count;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const ny = Math.sin(a), nz = Math.cos(a);
      k._v(P, -L / 2, r + ny * r, nz * r, 0, ny, nz, 0, i / seg);
      k._v(P, L / 2, r + ny * r, nz * r, 0, ny, nz, 1, i / seg);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2;
      P.i.push(a, a + 3, a + 1, a, a + 2, a + 3);
    }
    k.c(v === 1 ? 0xe0e0da : 0xc49a44).m(0.95, 0);
    for (const sx of [-1, 1]) {
      const c = k._v(P, (sx * L) / 2, r, 0, sx, 0, 0, 0, 0);
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * TAU;
        k._v(P, (sx * L) / 2, r + Math.sin(a) * r, Math.cos(a) * r, sx, 0, 0, 0, 0);
      }
      for (let i = 0; i < seg; i++) {
        if (sx > 0) P.i.push(c, c + 1 + i, c + 1 + ((i + 1) % seg));
        else P.i.push(c, c + 1 + ((i + 1) % seg), c + 1 + i);
      }
    }
  },

  scarecrow(k) {
    wood(k, 0x6b4a2c);
    k.cyl(0, 0, 0, 0.04, 0.035, 1.9, 6, true);
    k.tube(-0.7, 1.35, 0, 0.7, 1.35, 0, 0.03, 5, true);
    k.c(0x4a6ea8).m(0.9, 0);
    k.box(0, 1.15, 0, 0.55, 0.5, 0.18);
    k.box(-0.45, 1.33, 0, 0.4, 0.14, 0.14);
    k.box(0.45, 1.33, 0, 0.4, 0.14, 0.14);
    k.c(0xe8dcc0).m(0.9, 0);
    k.sphere(0, 1.6, 0, 0.16, 8, 6);
    k.c(0xd8b55a).m(0.95, 0);
    k.cyl(0, 1.7, 0, 0.36, 0.08, 0.16, 12, true);
    k.c(0x1a1a1a).m(0.8, 0);
    k.box(-0.05, 1.62, 0.15, 0.03, 0.03, 0.01);
    k.box(0.05, 1.62, 0.15, 0.03, 0.03, 0.01);
  },

  stone_lantern(k) {
    concrete(k, 0x9d998f);
    k.cyl(0, 0, 0, 0.42, 0.4, 0.14, 6, true);
    k.cyl(0, 0.14, 0, 0.28, 0.24, 0.14, 6, true);
    k.cyl(0, 0.28, 0, 0.12, 0.12, 0.62, 8, false);
    k.cyl(0, 0.9, 0, 0.28, 0.32, 0.12, 6, true);
    k.c(0xffd89a).m(0.5, 0, 0.7).begin('lamp');
    k.box(0, 1.17, 0, 0.3, 0.26, 0.3, 63 - 4 - 8);
    k.end('lamp');
    concrete(k, 0x9d998f);
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.box(sx * 0.17, 1.17, sz * 0.17, 0.08, 0.32, 0.08);
    k.cyl(0, 1.3, 0, 0.5, 0.12, 0.3, 6, true);
    k.sphere(0, 1.66, 0, 0.09, 6, 4);
    lampGlow(k, 0, 1.15, 0, 1.6, false, 0xffc070);
  },

  lantern_post(k) {
    wood(k, 0x3b2a1e);
    k.box(0, 1.35, 0, 0.12, 2.7, 0.12);
    k.box(0, 2.55, 0.3, 0.08, 0.08, 0.7);
    for (const z of [0.55]) {
      k.c(0x1a1a1a).m(0.6, 0);
      k.cyl(0, 2.24, z, 0.12, 0.12, 0.04, 10, true);
      k.cyl(0, 1.84, z, 0.12, 0.12, 0.04, 10, true);
      k.c(0xe8302a).m(0.6, 0, 0.9).begin('lamp');
      k.lathe(0, z, [[0.12, 1.88], [0.2, 1.96], [0.22, 2.06], [0.2, 2.16], [0.12, 2.24]], 12);
      k.end('lamp');
      k.c(0x1a1a1a).m(0.6, 0);
      k.tube(0, 2.28, z, 0, 2.51, z, 0.008, 3);
    }
    lampGlow(k, 0, 2.0, 0.55, 2.2, false, 0xff9060);
  },

  small_torii(k) {
    k.c(0xd0402a).m(0.55, 0);
    for (const sx of [-0.85, 0.85]) k.cyl(sx, 0, 0, 0.1, 0.085, 2.3, 10, false);
    k.box(0, 1.88, 0, 2.1, 0.12, 0.14);
    k.c(0x1a1a1a).m(0.6, 0);
    k.box(0, 2.36, 0, 2.6, 0.12, 0.24);
    k.c(0xd0402a).m(0.55, 0);
    k.box(0, 2.24, 0, 2.3, 0.14, 0.2);
    k.box(0, 2.07, 0, 0.12, 0.3, 0.1);
    k.c(0x1a1a1a).m(0.6, 0);
    for (const sx of [-0.85, 0.85]) k.cyl(sx, 0, 0, 0.12, 0.12, 0.2, 10, true);
  },

  billboard(k, v, A) {
    darkMetal(k);
    k.cyl(0, 0, 0, 0.28, 0.24, 6.2, 10, true);
    k.box(0, 5.3, -0.25, 6.4, 0.12, 0.6);
    k.s(SLOT.SIGN).c(0xffffff).m(0.5, 0);
    k.panel(0, 7.0, 0.11, 6.0, 3.0, A.uv('billboard_' + (v % 4)));
    k.panel(0, 7.0, -0.11, 6.0, 3.0, A.uv('billboard_' + ((v + 1) % 4)), true);
    k.s(SLOT.PAINT);
    paint(k, 0xd8dadc, 0.5, 0.5);
    k.box(0, 7.0, 0, 6.2, 3.2, 0.2, 1 | 2 | 4 | 8);
    k.box(0, 8.6, 0, 6.24, 0.08, 0.26);
    // spot lights
    for (const x of [-2, 0, 2]) {
      darkMetal(k);
      k.tube(x, 5.36, 0.1, x, 5.5, 0.6, 0.025, 4);
      k.c(0xfff4dc).m(0.3, 0, 0.6);
      k.box(x, 5.52, 0.64, 0.2, 0.12, 0.14);
    }
  },

  nobori(k, v, A) {
    k.c(0xe8e8e2).m(0.4, 0.3);
    k.cyl(0, 0, 0, 0.018, 0.018, 3.2, 5, true);
    k.tube(0, 3.05, 0, 0.42, 3.05, 0, 0.012, 3);
    concrete(k, 0x5a5a58);
    k.cyl(0, 0, 0, 0.18, 0.16, 0.12, 10, true);
    k.s(SLOT.CLOTH);
    // vertex colour r = flex weight (0 at the pole / top bar, 1 at the free corner)
    const uv = A.uv('nobori_' + (v % 6));
    const P = k.parts[SLOT.CLOTH];
    const cols = 3;
    const rows = 6;
    const W = 0.42;
    const H = 1.75;
    const y0 = 1.28;
    for (const face of [1, -1]) {
      const base = P.count;
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
          const fx = i / cols;
          const fy = j / rows;
          const wgt = Math.min(1, fx * 0.8 + (1 - fy) * 0.35);
          k.col[0] = Math.round(wgt * 255);
          k.col[1] = 255;
          k.col[2] = 255;
          k._v(P, 0.02 + fx * W, y0 + fy * H, face * 0.004, 0, 0, face, face > 0 ? uv[0] + fx * (uv[2] - uv[0]) : uv[2] - fx * (uv[2] - uv[0]), uv[1] + fy * (uv[3] - uv[1]));
        }
      }
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const a = base + j * (cols + 1) + i;
          if (face > 0) P.i.push(a, a + 1, a + cols + 2, a, a + cols + 2, a + cols + 1);
          else P.i.push(a, a + cols + 2, a + 1, a, a + cols + 1, a + cols + 2);
        }
      }
    }
    k.s(SLOT.PAINT);
  },

  fence(k, v) {
    const L = 2.5;
    if (v === 1) {
      // concrete block wall (ブロック塀)
      for (let c = 0; c < 6; c++) {
        concrete(k, c % 2 ? 0xb4b0a6 : 0xaba79d);
        k.box(0, 0.1 + c * 0.2, 0, L, 0.19, 0.15);
      }
      concrete(k, 0x9e9a90);
      k.box(0, 1.24, 0, L + 0.02, 0.06, 0.19);
      return;
    }
    if (v === 2) {
      // hedge
      k.c(0x2f5a2a).m(0.9, 0);
      k.box(0, 0.5, 0, L, 1.0, 0.7);
      k.c(0x3a6a32).m(0.9, 0);
      for (let i = 0; i < 4; i++) k.sphere(-0.95 + i * 0.63, 1.0, 0, 0.36, 7, 4, 0.5, Math.PI / 2);
      return;
    }
    if (v === 3) {
      // dark wooden slat fence (old town)
      wood(k, 0x3b2a1e);
      for (const x of [-1.2, 1.2]) k.box(x, 0.9, 0, 0.09, 1.8, 0.09);
      for (const y of [0.35, 1.5]) k.box(0, y, -0.05, L, 0.07, 0.04);
      for (let x = -1.15; x < 1.2; x += 0.12) k.box(x, 0.9, 0.0, 0.1, 1.7, 0.02);
      return;
    }
    // chain-link fence: posts + rails + see-through mesh
    galv(k);
    for (const x of [-1.25, 1.25]) k.cyl(x, 0, 0, 0.035, 0.035, 1.85, 6, true);
    k.tube(-1.25, 1.8, 0, 1.25, 1.8, 0, 0.022, 5);
    k.tube(-1.25, 0.1, 0, 1.25, 0.1, 0, 0.015, 4);
    k.s(SLOT.GLASS).c(0xffffff).m(0.5, 0);
    k.box(0, 0.95, 0, L, 1.7, 0.01, 16 | 32);
    k.s(SLOT.PAINT);
  },

  atm(k, v, A) {
    paint(k, 0xd8dde2, 0.4, 0.4);
    k.rbox(0, 0, 0, 0.95, 1.9, 0.78, 0.05, 2, true);
    k.s(SLOT.SIGN).c(0xffffff).m(0.25, 0.05);
    k.panel(0, 1.12, 0.392, 0.82, 1.02, A.uv('atm'));
    k.s(SLOT.PAINT);
    paint(k, 0x0f6fb8, 0.4, 0.3);
    k.box(0, 1.98, 0.12, 1.15, 0.16, 1.1);
    k.c(0xffffff).m(0.3, 0, 0.6).begin('lamp');
    k.box(0, 1.895, 0.45, 0.9, 0.02, 0.3, 8);
    k.end('lamp');
    k.c(0x1a1a1a).m(0.5, 0.2);
    k.box(0, 0.6, 0.38, 0.6, 0.08, 0.06);
  },

  curve_mirror(k) {
    paint(k, 0xe8641c, 0.45, 0.3);
    k.cyl(0, 0, 0, 0.038, 0.038, 3.0, 8, true);
    k.tube(0, 2.95, 0, 0, 3.0, 0.15, 0.03, 5);
    k.c(0xe8641c).m(0.45, 0.3);
    k.cyl(0, 2.85, 0.2, 0.42, 0.42, 0.0, 16, false);
    // mirror disc (facing +Z) with an orange rim, slightly convex
    const P = k.parts[SLOT.PAINT];
    k.c(0xc8d4dc).m(0.05, 1.0);
    const c = k._v(P, 0, 3.0, 0.24, 0, 0, 1, 0, 0);
    const n = 16;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      k._v(P, Math.cos(a) * 0.36, 3.0 + Math.sin(a) * 0.36, 0.2, Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.9, 0, 0);
    }
    for (let i = 0; i < n; i++) P.i.push(c, c + 1 + i, c + 1 + ((i + 1) % n));
    k.c(0xe8641c).m(0.45, 0.3);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      pts.push([Math.cos(a) * 0.39, 3.0 + Math.sin(a) * 0.39, 0.2]);
    }
    k.path(pts, 0.035, 4);
    k.box(0, 3.0, 0.15, 0.6, 0.06, 0.04);
  },

  signal_box(k) {
    paint(k, 0xb8bcbe, 0.5, 0.4);
    k.box(0, 0.6, 0, 0.6, 1.0, 0.4);
    k.box(0, 1.12, 0, 0.66, 0.04, 0.46);
    galv(k);
    k.box(0, 0.05, 0, 0.5, 0.1, 0.3);
    k.c(0x8a8e90).m(0.5, 0.5);
    k.box(0.15, 0.6, 0.205, 0.02, 0.6, 0.01, 16);
  },

  beer_crate(k, v) {
    const n = 1 + (v % 3);
    const col = v >= 3 ? 0xd8352a : 0xf2c21b;
    for (let i = 0; i < n; i++) {
      plastic(k, col);
      const y = i * 0.3;
      k.box(0, y + 0.15, 0, 0.46, 0.28, 0.33, 1 | 2 | 16 | 32 | 8);
      k.c(0x5a3a1e).m(0.4, 0.2);
      for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) k.cyl(-0.16 + c * 0.107, y + 0.02, -0.07 + r * 0.14, 0.033, 0.033, 0.26, 6, true);
    }
  },

  plastic_chair(k, v) {
    plastic(k, v === 1 ? 0xf2f2ee : 0xd8352a);
    k.box(0, 0.44, 0.02, 0.44, 0.04, 0.42);
    k.box(0, 0.68, -0.2, 0.44, 0.42, 0.04);
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.tube(sx * 0.2, 0, sz * 0.19, sx * 0.19, 0.44, sz * 0.18, 0.02, 4);
  },

  cardboard(k, v) {
    const s = [0.5, 0.42, 0.6][v % 3];
    k.c(0xb88a58).m(0.9, 0);
    k.box(0, s * 0.35, 0, s, s * 0.7, s * 0.8);
    k.c(0xd8c8a0).m(0.6, 0);
    k.box(0, s * 0.7 + 0.002, 0, s * 0.18, 0.004, s * 0.8, 4);
  },

  tire_stack(k, v) {
    const n = 2 + (v % 3);
    for (let i = 0; i < n; i++) {
      rubber(k);
      k.cyl(0, i * 0.22, 0, 0.32, 0.32, 0.21, 12, false);
      k.c(0x2a2a2a).m(0.9, 0);
      k.lathe(0, 0, [[0.32, i * 0.22 + 0.21], [0.18, i * 0.22 + 0.21]], 12);
    }
  },

  can(k, v) {
    const cols = [0xd22d2d, 0x2b6fd6, 0xf0b51c, 0x3a9a4a];
    k.c(cols[v % 4]).m(0.3, 0.8);
    k.cyl(0, 0, 0, 0.033, 0.033, 0.122, 8, true, true);
    k.c(0xd0d4d8).m(0.25, 0.95);
    k.cyl(0, 0.11, 0, 0.033, 0.028, 0.012, 8, true);
  },

  cash(k) {
    k.c(0xcfe0c0).m(0.8, 0);
    k.box(0, 0.03, 0, 0.16, 0.06, 0.08);
    k.c(0xc0a060).m(0.6, 0);
    k.box(0, 0.03, 0, 0.03, 0.062, 0.082);
  },

};
