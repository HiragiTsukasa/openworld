// MUGEN CITY — destruction helper: pre-fractured breakable structures (data only, owned by
// `combat`). Each builder returns the box pieces a structure is made of (local space: origin at
// the ground centre, facing +Z); destruction.js draws them through the shared piece pool and
// turns them into debris bodies piece by piece.
//
//   STRUCTS[kind] = { jp, material, hp, brk (vehicle momentum t·m/s that smashes it), flammable,
//                     alarm, radius, height, build(rnd) → {pieces: [piece], colliders: [box]} }
//   piece: {x, y, z, hx, hy, hz, mat, color, ry, rx, glass, core}

const WOOD = [0x8a6a44, 0x7a5a36, 0x9b7b52, 0x846240];
const WOOD_DARK = [0x5a4028, 0x4e3620, 0x664a2e];
const STEEL = [0x8f959c, 0x7b8188, 0x9aa0a7];
const CONC = [0xa3a39d, 0x93938c, 0xb0afa8];
const CARD = [0xb08d5e, 0xa07c4e, 0xbf9c6c];
const ACCENT = [0xff3d71, 0x2de2e6, 0xffd23f, 0xf2f2ee];

function pc(x, y, z, hx, hy, hz, mat, color, o) {
  return { x, y, z, hx, hy, hz, mat, color, ry: (o && o.ry) || 0, rx: (o && o.rx) || 0, glass: !!(o && o.glass), core: !!(o && o.core) };
}
const pick = (arr, rnd) => arr[(rnd() * arr.length) | 0];
const box = (x, y, z, hx, hy, hz) => ({ x, y, z, hx, hy, hz });

export const STRUCTS = {
  wood_fence: {
    jp: '木の柵',
    material: 'wood',
    hp: 45,
    brk: 3,
    flammable: true,
    radius: 1.4,
    height: 1.25,
    build(rnd) {
      const p = [];
      p.push(pc(-1.14, 0.62, 0, 0.045, 0.62, 0.045, 'wood', pick(WOOD_DARK, rnd), { core: true }));
      p.push(pc(1.14, 0.62, 0, 0.045, 0.62, 0.045, 'wood', pick(WOOD_DARK, rnd), { core: true }));
      p.push(pc(0, 0.35, -0.03, 1.2, 0.035, 0.02, 'wood', pick(WOOD_DARK, rnd)));
      p.push(pc(0, 0.95, -0.03, 1.2, 0.035, 0.02, 'wood', pick(WOOD_DARK, rnd)));
      for (let i = 0; i < 10; i++) {
        const h = 0.56 + rnd() * 0.05;
        p.push(pc(-1.03 + i * 0.229, h + 0.04, 0.012, 0.098, h, 0.012, 'wood', pick(WOOD, rnd)));
      }
      return { pieces: p, colliders: [box(0, 0.62, 0, 1.2, 0.62, 0.06)] };
    },
  },
  crate_stack: {
    jp: '木箱の山',
    material: 'wood',
    hp: 55,
    brk: 3,
    flammable: true,
    radius: 1.2,
    height: 1.7,
    build(rnd) {
      const p = [];
      const col = [];
      const crate = (cx, cy, cz, ry) => {
        const c = pick(WOOD, rnd);
        const d = pick(WOOD_DARK, rnd);
        const h = 0.4;
        const t = 0.022;
        const s = Math.sin(ry);
        const k = Math.cos(ry);
        const at = (lx, lz) => [cx + lx * k + lz * s, cz - lx * s + lz * k];
        let q = at(h - t, 0);
        p.push(pc(q[0], cy, q[1], t, h, h, 'wood', c, { ry }));
        q = at(-h + t, 0);
        p.push(pc(q[0], cy, q[1], t, h, h, 'wood', c, { ry }));
        q = at(0, h - t);
        p.push(pc(q[0], cy, q[1], h, h, t, 'wood', d, { ry }));
        q = at(0, -h + t);
        p.push(pc(q[0], cy, q[1], h, h, t, 'wood', d, { ry }));
        p.push(pc(cx, cy + h - t, cz, h, t, h, 'wood', c, { ry }));
        p.push(pc(cx, cy - h + t, cz, h, t, h, 'wood', d, { ry }));
        // corner posts and a batten on two sides: reads as a crate, not a brown cube
        const b2 = pick(WOOD_DARK, rnd);
        const e = h - 0.004;
        for (let i = 0; i < 4; i++) {
          q = at(i & 1 ? e : -e, i & 2 ? e : -e);
          p.push(pc(q[0], cy, q[1], 0.042, h + 0.012, 0.042, 'wood', b2, { ry }));
        }
        q = at(0, h + 0.006);
        p.push(pc(q[0], cy, q[1], h - 0.05, 0.055, 0.014, 'wood', b2, { ry }));
        q = at(h + 0.006, 0);
        p.push(pc(q[0], cy, q[1], 0.014, 0.055, h - 0.05, 'wood', b2, { ry }));
        col.push(box(cx, cy, cz, h, h, h));
      };
      crate(-0.45, 0.4, 0, 0.12);
      crate(0.45, 0.4, 0.06, -0.2);
      crate(0.02, 1.2, 0.02, 0.5);
      return { pieces: p, colliders: col };
    },
  },
  cardboard_pile: {
    jp: '段ボールの山',
    material: 'cardboard',
    hp: 14,
    brk: 0.5,
    flammable: true,
    radius: 0.9,
    height: 1.1,
    build(rnd) {
      const p = [];
      const col = [];
      const spots = [
        [-0.32, 0.2, 0, 0.3, 0.2, 0.24],
        [0.3, 0.18, 0.05, 0.26, 0.18, 0.26],
        [0, 0.56, 0.02, 0.28, 0.17, 0.22],
        [-0.36, 0.55, -0.02, 0.2, 0.15, 0.2],
        [0.05, 0.88, 0, 0.22, 0.14, 0.2],
      ];
      for (const s of spots) {
        p.push(pc(s[0], s[1], s[2], s[3], s[4], s[5], 'cardboard', pick(CARD, rnd), { ry: (rnd() - 0.5) * 0.7 }));
        col.push(box(s[0], s[1], s[2], s[3], s[4], s[5]));
      }
      return { pieces: p, colliders: col };
    },
  },
  pallet_stack: {
    jp: 'パレットの山',
    material: 'wood',
    hp: 40,
    brk: 2,
    flammable: true,
    radius: 1.0,
    height: 0.6,
    build(rnd) {
      const p = [];
      const n = 3 + (rnd() < 0.5 ? 1 : 0);
      const pitch = 0.13;
      for (let k = 0; k < n; k++) {
        const y0 = k * pitch;
        const ry = (rnd() - 0.5) * 0.18;
        const c = Math.cos(ry);
        const s = Math.sin(ry);
        const ox = (rnd() - 0.5) * 0.07;
        const oz = (rnd() - 0.5) * 0.07;
        const add = (x, y, z, hx, hy, hz, color, core) => p.push(pc(ox + x * c + z * s, y0 + y, oz - x * s + z * c, hx, hy, hz, 'wood', color, { ry, core }));
        for (let i = -1; i <= 1; i++) add(0, 0.009, i * 0.45, 0.6, 0.009, 0.05, pick(WOOD_DARK, rnd), false);
        for (let i = -1; i <= 1; i++) add(i * 0.55, 0.063, 0, 0.045, 0.045, 0.5, pick(WOOD_DARK, rnd), k === 0);
        for (let i = -2; i <= 2; i++) add(0, 0.117, i * 0.225, 0.6, 0.009, 0.05, pick(WOOD, rnd), false);
      }
      const hh = (n * pitch) / 2;
      return { pieces: p, colliders: [box(0, hh, 0, 0.62, hh, 0.52)] };
    },
  },
  glass_panel: {
    jp: 'ガラスパネル',
    material: 'glass',
    hp: 14,
    brk: 1.5,
    radius: 1.3,
    height: 2.35,
    build() {
      const p = [];
      const st = 0x4a5057;
      p.push(pc(-1.0, 1.17, 0, 0.035, 1.17, 0.035, 'metal', st, { core: true }));
      p.push(pc(1.0, 1.17, 0, 0.035, 1.17, 0.035, 'metal', st, { core: true }));
      p.push(pc(0, 2.3, 0, 1.0, 0.035, 0.035, 'metal', st));
      p.push(pc(0, 0.06, 0, 1.0, 0.035, 0.035, 'metal', st));
      p.push(pc(0, 1.18, 0, 0.965, 1.085, 0.008, 'glass', 0xbfe6ee, { glass: true }));
      return { pieces: p, colliders: [box(0, 1.17, 0, 1.03, 1.17, 0.04)] };
    },
  },
  shop_front: {
    jp: 'ショーウィンドウ',
    material: 'glass',
    hp: 40,
    brk: 6,
    alarm: true,
    radius: 2.4,
    height: 3.2,
    build(rnd) {
      const p = [];
      const st = 0x33383e;
      const accent = pick(ACCENT, rnd);
      p.push(pc(0, 0.25, 0, 2.1, 0.25, 0.1, 'concrete', pick(CONC, rnd), { core: true }));
      for (const x of [-2.06, 0, 2.06]) p.push(pc(x, 1.5, 0, 0.05, 1.0, 0.05, 'metal', st, { core: true }));
      p.push(pc(0, 2.6, 0, 2.1, 0.12, 0.06, 'metal', st));
      p.push(pc(0, 2.96, 0.02, 2.1, 0.24, 0.05, 'plastic', accent));
      p.push(pc(-1.03, 1.5, 0, 0.98, 0.98, 0.008, 'glass', 0xbfe6ee, { glass: true }));
      p.push(pc(1.03, 1.5, 0, 0.98, 0.98, 0.008, 'glass', 0xbfe6ee, { glass: true }));
      return { pieces: p, colliders: [box(0, 1.6, 0, 2.12, 1.6, 0.08)] };
    },
  },
  scaffold: {
    jp: '足場',
    material: 'metal',
    hp: 150,
    brk: 12,
    radius: 1.7,
    height: 4.1,
    build(rnd) {
      const p = [];
      const s = () => pick(STEEL, rnd);
      for (const x of [-1.2, 1.2]) for (const z of [-0.6, 0.6]) p.push(pc(x, 2.0, z, 0.03, 2.0, 0.03, 'metal', s(), { core: true }));
      for (const y of [2.0, 3.9]) {
        for (const z of [-0.6, 0.6]) p.push(pc(0, y, z, 1.2, 0.025, 0.025, 'metal', s()));
        for (const x of [-1.2, 1.2]) p.push(pc(x, y, 0, 0.025, 0.025, 0.6, 'metal', s()));
      }
      for (const y of [2.06, 3.96]) for (let i = 0; i < 3; i++) p.push(pc(0, y, -0.38 + i * 0.38, 1.18, 0.02, 0.17, 'wood', pick(WOOD, rnd)));
      p.push(pc(0, 1.0, -0.62, 1.55, 0.02, 0.02, 'metal', s(), { rx: 0, ry: 0 }));
      p.push(pc(0, 3.0, -0.62, 1.2, 0.02, 0.02, 'metal', s()));
      return {
        pieces: p,
        colliders: [box(-1.2, 2.0, 0, 0.05, 2.0, 0.62), box(1.2, 2.0, 0, 0.05, 2.0, 0.62), box(0, 2.05, 0, 1.2, 0.04, 0.6), box(0, 3.95, 0, 1.2, 0.04, 0.6)],
      };
    },
  },
  shed: {
    jp: '物置小屋',
    material: 'wood',
    hp: 170,
    brk: 15,
    flammable: true,
    radius: 1.9,
    height: 2.4,
    build(rnd) {
      const p = [];
      const w = () => pick(WOOD, rnd);
      for (let i = 0; i < 4; i++) p.push(pc(-0.9 + i * 0.6, 1.05, -1.0, 0.3, 1.05, 0.02, 'wood', w()));
      p.push(pc(-0.9, 1.05, 1.0, 0.3, 1.05, 0.02, 'wood', w()));
      p.push(pc(0.9, 1.05, 1.0, 0.3, 1.05, 0.02, 'wood', w()));
      p.push(pc(0, 1.0, 1.0, 0.6, 1.0, 0.025, 'wood', pick(WOOD_DARK, rnd)));
      for (const x of [-1.2, 1.2]) for (let i = 0; i < 3; i++) p.push(pc(x, 1.05, -0.667 + i * 0.667, 0.02, 1.05, 0.333, 'wood', w()));
      for (const x of [-1.2, 1.2]) for (const z of [-1.0, 1.0]) p.push(pc(x, 1.08, z, 0.05, 1.08, 0.05, 'wood', pick(WOOD_DARK, rnd), { core: true }));
      p.push(pc(-0.66, 2.24, 0, 0.7, 0.018, 1.12, 'metal', 0x6f7a80, { rx: 0 }));
      p.push(pc(0.66, 2.24, 0, 0.7, 0.018, 1.12, 'metal', 0x7b868c));
      return { pieces: p, colliders: [box(0, 1.1, 0, 1.22, 1.1, 1.02)] };
    },
  },
  kiosk: {
    jp: '売店',
    material: 'wood',
    hp: 110,
    brk: 9,
    flammable: true,
    radius: 1.7,
    height: 2.6,
    build(rnd) {
      const p = [];
      const accent = pick(ACCENT, rnd);
      const body = 0xe9e4d8;
      for (const x of [-1.1, 1.1]) for (const z of [-0.7, 0.7]) p.push(pc(x, 1.25, z, 0.04, 1.25, 0.04, 'wood', pick(WOOD_DARK, rnd), { core: true }));
      p.push(pc(0, 0.5, 0.7, 1.08, 0.5, 0.03, 'wood', body));
      p.push(pc(0, 1.03, 0.74, 1.15, 0.03, 0.2, 'wood', pick(WOOD, rnd)));
      for (const x of [-1.1, 1.1]) p.push(pc(x, 1.1, 0, 0.03, 1.1, 0.68, 'wood', body));
      p.push(pc(-0.55, 1.1, -0.7, 0.55, 1.1, 0.03, 'wood', body));
      p.push(pc(0.55, 1.1, -0.7, 0.55, 1.1, 0.03, 'wood', body));
      p.push(pc(0, 2.53, 0.1, 1.3, 0.04, 0.98, 'plastic', accent));
      p.push(pc(0, 2.2, 0.8, 1.1, 0.2, 0.03, 'plastic', 0x1c1e26));
      p.push(pc(0, 2.2, 0.835, 0.8, 0.1, 0.006, 'plastic', accent));
      return { pieces: p, colliders: [box(0, 0.55, 0, 1.14, 0.55, 0.74), box(-1.1, 1.8, 0, 0.06, 0.75, 0.72), box(1.1, 1.8, 0, 0.06, 0.75, 0.72), box(0, 2.53, 0.1, 1.3, 0.05, 0.98)] };
    },
  },
  billboard: {
    jp: '立て看板',
    material: 'metal',
    hp: 220,
    brk: 20,
    radius: 2.3,
    height: 6.2,
    build(rnd) {
      const p = [];
      const s = () => pick(STEEL, rnd);
      for (const x of [-1.5, 1.5]) p.push(pc(x, 2.6, 0, 0.08, 2.6, 0.08, 'metal', s(), { core: true }));
      for (const y of [4.25, 5.95]) p.push(pc(0, y, 0, 2.0, 0.05, 0.05, 'metal', s()));
      const a = pick(ACCENT, rnd);
      const b = pick(ACCENT, rnd);
      for (let i = 0; i < 4; i++) p.push(pc(-1.5 + i, 5.1, 0.08, 0.5, 0.95, 0.02, 'metal', i === 1 || i === 2 ? a : b === a ? 0x1c1e26 : b));
      p.push(pc(0, 5.1, 0.105, 1.3, 0.22, 0.006, 'plastic', 0x1c1e26));
      return { pieces: p, colliders: [box(-1.5, 2.6, 0, 0.1, 2.6, 0.1), box(1.5, 2.6, 0, 0.1, 2.6, 0.1), box(0, 5.1, 0.04, 2.0, 1.0, 0.08)] };
    },
  },
  sign: {
    jp: '看板',
    material: 'metal',
    hp: 30,
    brk: 2,
    radius: 0.7,
    height: 2.3,
    build(rnd) {
      const p = [];
      p.push(pc(0, 1.1, 0, 0.035, 1.1, 0.035, 'metal', pick(STEEL, rnd), { core: true }));
      p.push(pc(0, 1.9, 0.045, 0.45, 0.3, 0.015, 'metal', pick(ACCENT, rnd)));
      return { pieces: p, colliders: [box(0, 1.1, 0, 0.06, 1.1, 0.06), box(0, 1.9, 0.045, 0.45, 0.3, 0.03)] };
    },
  },
  concrete_barrier: {
    jp: 'コンクリート塀',
    material: 'concrete',
    hp: 320,
    brk: 30,
    radius: 1.3,
    height: 1.0,
    build(rnd) {
      const p = [];
      const w = [0.52, 0.36, 0.44, 0.3, 0.38];
      let x = -1.0;
      for (let i = 0; i < w.length; i++) {
        p.push(pc(x + w[i] * 0.5, 0.26, 0, w[i] * 0.5, 0.26, 0.22, 'concrete', pick(CONC, rnd), { core: i === 0 || i === 4 }));
        p.push(pc(x + w[i] * 0.5, 0.74, 0, w[i] * 0.5, 0.22, 0.13, 'concrete', pick(CONC, rnd)));
        x += w[i];
      }
      return { pieces: p, colliders: [box(0, 0.26, 0, 1.0, 0.26, 0.22), box(0, 0.74, 0, 1.0, 0.22, 0.13)] };
    },
  },
};

export const STRUCT_KINDS = Object.keys(STRUCTS);
export default STRUCTS;
