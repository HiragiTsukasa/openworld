// MUGEN CITY — vehicle model kit (vmodel module). Not a system: pure helpers used by
// models_road.js (and by models_special.js through the legacy blueprint API at the end).
//
// A vehicle model is assembled from up to five meshes that share ONE skeleton:
//   paint  (SkinnedMesh, per-instance car-paint material: colours, livery tones, panel lines,
//           dirt, scratches, burn — all in the shader)
//   detail (SkinnedMesh, shared atlas material: trim, chrome, rubber, rims, interior, decals)
//   glass  (SkinnedMesh, shared glossy glass material; panes crack / vanish per instance)
//   light  (SkinnedMesh, per-instance lens material: every lamp is a channel of one uniform array)
//   glow   (Mesh, additive fake light cones / ground pools / halos — only drawn while a lamp is on)
// Doors, bonnet, boot, bumpers, wheels (pivot → spin → tyre), steering wheel, handlebars, ladders …
// are bones, so moving parts cost no extra draw calls. LOD1 is one static mesh (≈ 600 tris).
//
// Geometry is generated once per (id, lod) into a BLUEPRINT by a `Kit` and shared by all
// instances; `instantiateKit(bp, opts)` creates the per-instance bones / materials only.
// Model space: +Z forward, +Y up, +X = the vehicle's LEFT, origin at ground centre.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G } from '../../core/game.js';
import { valueNoise2p, valueNoise3 } from '../../core/rng.js';
import { manageTexture, restoreTexture } from '../../render/tex_core.js';

// =================================================================================================
// 1. Constants
// =================================================================================================

/** Light channels (index into the per-instance uniform array). */
export const LID = {
  NONE: 0, HEAD: 1, TAIL: 2, REVERSE: 3, IND_L: 4, IND_R: 5, SIREN_A: 6, SIREN_B: 7, INTERIOR: 8,
  SIGN: 9, DRL: 10, BEACON: 11, HIGH: 12, DASH: 13, AUX: 14, PLATE: 15,
};

/** Paint tones (vertex attribute of the paint mesh). */
export const TONE = { P1: 0, P2: 1, P3: 2, GAP: 3, BLACK: 4, CHROME: 5, GLOSS: 6 };

// LOD1 tone classes
const L1 = { FLAT: 3, METAL: 4, GLASS: 5, LENS: 6 };

/** Atlas swatches: name → [sRGB hex, roughness, metalness, alpha, lod1 class]. */
export const SW = {
  rubber: [0x19191b, 0.9, 0, 1, L1.FLAT],
  tyreSide: [0x222225, 0.8, 0, 1, L1.FLAT],
  black: [0x111214, 0.55, 0, 1, L1.FLAT],
  satin: [0x0c0c0d, 0.38, 0.1, 1, L1.FLAT],
  gloss: [0x060607, 0.12, 0, 1, L1.FLAT],
  chrome: [0xeef1f4, 0.06, 1, 1, L1.METAL],
  chromeDark: [0x585c62, 0.12, 1, 1, L1.METAL],
  alloy: [0xc9cdd3, 0.24, 1, 1, L1.METAL],
  darkAlloy: [0x3b3e43, 0.32, 0.9, 1, L1.METAL],
  steel: [0x8e9298, 0.36, 0.9, 1, L1.METAL],
  disc: [0x76787c, 0.42, 0.95, 1, L1.METAL],
  caliper: [0xb3121c, 0.32, 0.2, 1, L1.FLAT],
  caliperY: [0xe0a80c, 0.32, 0.2, 1, L1.FLAT],
  intDark: [0x2a2b30, 0.85, 0, 1, L1.FLAT],
  intGrey: [0x62656c, 0.85, 0, 1, L1.FLAT],
  intBeige: [0xb8a98e, 0.8, 0, 1, L1.FLAT],
  leather: [0x5b3423, 0.5, 0, 1, L1.FLAT],
  leatherRed: [0x7a1a1c, 0.45, 0, 1, L1.FLAT],
  carpet: [0x1d1d20, 0.95, 0, 1, L1.FLAT],
  dash: [0x1a1b1e, 0.62, 0, 1, L1.FLAT],
  seat: [0x34363c, 0.92, 0, 1, L1.FLAT],
  white: [0xeeeeea, 0.45, 0, 1, L1.FLAT],
  grey: [0x6a6e74, 0.6, 0, 1, L1.FLAT],
  under: [0x1b1b1c, 0.9, 0, 1, L1.FLAT],
  chassis: [0x50545b, 0.82, 0.1, 1, L1.FLAT],
  engine: [0x9a9ea5, 0.42, 0.85, 1, L1.METAL],
  exhaust: [0xb7ada0, 0.3, 1, 1, L1.METAL],
  red: [0xc41a1a, 0.4, 0, 1, L1.FLAT],
  yellow: [0xf2b90c, 0.45, 0, 1, L1.FLAT],
  orange: [0xe8661a, 0.45, 0, 1, L1.FLAT],
  blue: [0x1f4fa8, 0.4, 0, 1, L1.FLAT],
  navy: [0x18223a, 0.45, 0, 1, L1.FLAT],
  green: [0x2f7a3a, 0.45, 0, 1, L1.FLAT],
  wood: [0x6e4c2e, 0.8, 0, 1, L1.FLAT],
  alu: [0xd3d6da, 0.35, 0.75, 1, L1.METAL],
  aluDark: [0x9da1a7, 0.4, 0.7, 1, L1.METAL],
  canvas: [0x5a6343, 0.9, 0, 1, L1.FLAT],
  reflR: [0x8a0d14, 0.3, 0, 1, L1.FLAT],
  reflA: [0xc06a0c, 0.3, 0, 1, L1.FLAT],
  mirror: [0xdfe6ee, 0.02, 1, 1, L1.METAL],
  gold: [0xc8a23a, 0.3, 1, 1, L1.METAL],
  hose: [0xd8d0b8, 0.7, 0, 1, L1.FLAT],
  glassClear: [0x2b3843, 0.05, 0, 0.46, L1.GLASS],
  glassTint: [0x12171c, 0.05, 0, 0.8, L1.GLASS],
  glassWind: [0x33414b, 0.05, 0, 0.36, L1.GLASS],
  glassLamp: [0xdfe6ec, 0.05, 0, 0.25, L1.GLASS],
  glassNone: [0x000000, 1, 0, 0, L1.GLASS],
  lens: [0xffffff, 0.1, 0, 1, L1.LENS],
  lensDim: [0x9a9a9a, 0.1, 0, 1, L1.LENS],
};

const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP","Yu Gothic","Meiryo",system-ui,sans-serif';

// =================================================================================================
// 2. Small utilities
// =================================================================================================

const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const IDENTITY = new THREE.Matrix4();

/** linear-space rgb of an sRGB hex colour → [r, g, b] */
function lin(hex) {
  _c.setHex(hex);
  return [_c.r, _c.g, _c.b];
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

/** tiny deterministic PRNG (atlas drawing, dents) */
function prng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// =================================================================================================
// 3. Atlas (one 1024² colour canvas + one ORM canvas: G = roughness, B = metalness)
// =================================================================================================

let ATLAS = null;

function ormStyle(rough, metal) {
  return 'rgb(0,' + Math.round(rough * 255) + ',' + Math.round(metal * 255) + ')';
}

function rgba(hex, a) {
  return 'rgba(' + ((hex >> 16) & 255) + ',' + ((hex >> 8) & 255) + ',' + (hex & 255) + ',' + (a === undefined ? 1 : a) + ')';
}

/** draw `fn(ctx)` on the colour canvas with `col` and on the ORM canvas with rough/metal */
function both(c, o, col, rough, metal, fn) {
  c.fillStyle = c.strokeStyle = col;
  o.fillStyle = o.strokeStyle = ormStyle(rough, metal);
  fn(c);
  fn(o);
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
  ctx.fill();
}

function ring(ctx, x, y, r0, r1) {
  ctx.beginPath();
  ctx.arc(x, y, r1, 0, Math.PI * 2);
  ctx.arc(x, y, Math.max(0.1, r0), 0, Math.PI * 2, true);
  ctx.fill();
}

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** spoke wedge from r0 to r1 at angle a with angular half widths w0 (inner) / w1 (outer) */
function spoke(ctx, cx, cy, a, r0, r1, w0, w1) {
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a - w0) * r0, cy + Math.sin(a - w0) * r0);
  ctx.lineTo(cx + Math.cos(a - w1) * r1, cy + Math.sin(a - w1) * r1);
  ctx.lineTo(cx + Math.cos(a + w1) * r1, cy + Math.sin(a + w1) * r1);
  ctx.lineTo(cx + Math.cos(a + w0) * r0, cy + Math.sin(a + w0) * r0);
  ctx.closePath();
  ctx.fill();
}

function drawRim(c, o, x, y, s, style) {
  const cx = x + s / 2;
  const cy = y + s / 2;
  const R = s / 2 - 1;
  const lipW = R * 0.1;
  const hub = (col, rough, metal, r) => both(c, o, col, rough, metal, (k) => circle(k, cx, cy, R * r));
  const lip = (col, rough, metal) => both(c, o, col, rough, metal, (k) => ring(k, cx, cy, R - lipW, R));
  const nuts = (n, rr, col) => both(c, o, col || '#d9dde2', 0.2, 1, (k) => {
    for (let i = 0; i < n; i++) circle(k, cx + Math.cos((i / n) * Math.PI * 2) * R * rr, cy + Math.sin((i / n) * Math.PI * 2) * R * rr, R * 0.035);
  });
  const spokes = (n, col, rough, metal, r0, w0, w1, twin, offset) => both(c, o, col, rough, metal, (k) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (offset || 0);
      if (twin) {
        spoke(k, cx, cy, a - twin, R * r0, R - lipW * 0.5, w0, w1);
        spoke(k, cx, cy, a + twin, R * r0, R - lipW * 0.5, w0, w1);
      } else spoke(k, cx, cy, a, R * r0, R - lipW * 0.5, w0, w1);
    }
  });
  if (style === 'sport5') {
    lip('#d4d8de', 0.18, 1);
    spokes(5, '#c3c8cf', 0.25, 1, 0.2, 0.2, 0.055, 0.1);
    hub('#c9ced5', 0.25, 1, 0.27);
    nuts(5, 0.17);
    hub('#1a1b1e', 0.4, 0.3, 0.09);
  } else if (style === 'mesh') {
    lip('#e2e5ea', 0.12, 1);
    spokes(10, '#b9bec6', 0.26, 1, 0.22, 0.13, 0.035);
    both(c, o, '#b9bec6', 0.26, 1, (k) => {
      k.lineWidth = R * 0.035;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const b = ((i + 1) / 10) * Math.PI * 2;
        k.beginPath();
        k.moveTo(cx + Math.cos(a) * R * 0.85, cy + Math.sin(a) * R * 0.85);
        k.lineTo(cx + Math.cos(b) * R * 0.5, cy + Math.sin(b) * R * 0.5);
        k.moveTo(cx + Math.cos(b) * R * 0.85, cy + Math.sin(b) * R * 0.85);
        k.lineTo(cx + Math.cos(a) * R * 0.5, cy + Math.sin(a) * R * 0.5);
        k.stroke();
      }
    });
    hub('#c0c5cc', 0.25, 1, 0.25);
    nuts(5, 0.16, '#e8b830');
    hub('#d0d4da', 0.15, 1, 0.08);
  } else if (style === 'steel') {
    both(c, o, '#2a2b2e', 0.5, 0.6, (k) => circle(k, cx, cy, R));
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 6; i++) circle(c, cx + Math.cos((i / 6) * Math.PI * 2 + 0.5) * R * 0.62, cy + Math.sin((i / 6) * Math.PI * 2 + 0.5) * R * 0.62, R * 0.12);
    c.globalCompositeOperation = 'source-over';
    both(c, o, '#3a3b3f', 0.45, 0.6, (k) => ring(k, cx, cy, R * 0.8, R * 0.86));
    hub('#9ea3aa', 0.3, 1, 0.24);
    nuts(4, 0.16, '#cfd3d8');
    hub('#2f3034', 0.4, 0.5, 0.08);
  } else if (style === 'hubcap') {
    both(c, o, '#b5bac1', 0.32, 0.2, (k) => circle(k, cx, cy, R));
    both(c, o, '#8d939b', 0.4, 0.2, (k) => ring(k, cx, cy, R * 0.92, R * 0.96));
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      c.save();
      c.translate(cx + Math.cos(a) * R * 0.66, cy + Math.sin(a) * R * 0.66);
      c.rotate(a);
      c.fillRect(-R * 0.14, -R * 0.06, R * 0.28, R * 0.12);
      c.restore();
    }
    c.globalCompositeOperation = 'source-over';
    both(c, o, '#c9cdd3', 0.25, 0.3, (k) => circle(k, cx, cy, R * 0.3));
    both(c, o, '#6a6f76', 0.35, 0.3, (k) => ring(k, cx, cy, R * 0.28, R * 0.31));
  } else if (style === 'deep') {
    lip('#f0f2f5', 0.06, 1);
    both(c, o, '#e6e9ed', 0.08, 1, (k) => ring(k, cx, cy, R * 0.7, R - lipW));
    spokes(8, '#3d4046', 0.3, 0.9, 0.2, 0.16, 0.07, 0, 0.2);
    hub('#45484e', 0.3, 0.9, 0.25);
    nuts(6, 0.16, '#d5d9de');
    hub('#cfd3d8', 0.1, 1, 0.08);
  } else if (style === 'truck') {
    both(c, o, '#e8e8e4', 0.45, 0.3, (k) => circle(k, cx, cy, R));
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 8; i++) circle(c, cx + Math.cos((i / 8) * Math.PI * 2) * R * 0.66, cy + Math.sin((i / 8) * Math.PI * 2) * R * 0.66, R * 0.1);
    c.globalCompositeOperation = 'source-over';
    both(c, o, '#6f747b', 0.35, 1, (k) => circle(k, cx, cy, R * 0.42));
    nuts(10, 0.34, '#d0d3d7');
    both(c, o, '#8a9098', 0.3, 1, (k) => circle(k, cx, cy, R * 0.2));
  } else if (style === 'offroad') {
    lip('#2c2d30', 0.5, 0.4);
    both(c, o, '#9fa4ab', 0.3, 1, (k) => {
      for (let i = 0; i < 16; i++) circle(k, cx + Math.cos((i / 16) * Math.PI * 2) * R * 0.95, cy + Math.sin((i / 16) * Math.PI * 2) * R * 0.95, R * 0.025);
    });
    spokes(6, '#1f2023', 0.45, 0.5, 0.2, 0.24, 0.12);
    hub('#232427', 0.45, 0.5, 0.28);
    nuts(6, 0.18, '#a8adb3');
    hub('#55585e', 0.3, 0.8, 0.09);
  } else if (style === 'turbine') {
    lip('#2a2c30', 0.2, 0.9);
    both(c, o, '#2f3236', 0.25, 0.95, (k) => {
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        k.beginPath();
        k.moveTo(cx + Math.cos(a) * R * 0.25, cy + Math.sin(a) * R * 0.25);
        k.quadraticCurveTo(cx + Math.cos(a + 0.35) * R * 0.6, cy + Math.sin(a + 0.35) * R * 0.6, cx + Math.cos(a + 0.5) * R * 0.92, cy + Math.sin(a + 0.5) * R * 0.92);
        k.lineTo(cx + Math.cos(a + 0.62) * R * 0.92, cy + Math.sin(a + 0.62) * R * 0.92);
        k.quadraticCurveTo(cx + Math.cos(a + 0.5) * R * 0.6, cy + Math.sin(a + 0.5) * R * 0.6, cx + Math.cos(a + 0.2) * R * 0.25, cy + Math.sin(a + 0.2) * R * 0.25);
        k.fill();
      }
    });
    hub('#34373c', 0.25, 0.95, 0.27);
    hub('#e9c13a', 0.3, 1, 0.1);
  } else if (style === 'bicycle') {
    lip('#c9cdd3', 0.25, 1);
    both(c, o, '#d7dadf', 0.2, 1, (k) => {
      k.lineWidth = Math.max(1, R * 0.012);
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        const h = (i % 2 ? 1 : -1) * 0.12;
        k.beginPath();
        k.moveTo(cx + Math.cos(a + h) * R * 0.08, cy + Math.sin(a + h) * R * 0.08);
        k.lineTo(cx + Math.cos(a) * (R - lipW), cy + Math.sin(a) * (R - lipW));
        k.stroke();
      }
    });
    hub('#b9bec5', 0.25, 1, 0.09);
  } else if (style === 'moto') {
    lip('#2a2b2e', 0.35, 0.8);
    spokes(3, '#2e3034', 0.32, 0.85, 0.2, 0.2, 0.06, 0.13);
    both(c, o, '#e8c42e', 0.3, 0.5, (k) => ring(k, cx, cy, R - lipW - 1.5, R - lipW + 0.5));
    hub('#313337', 0.3, 0.85, 0.24);
    hub('#a9aeb5', 0.2, 1, 0.1);
  } else {
    // kart: 4 spoke magnesium
    lip('#b8bcc2', 0.3, 1);
    spokes(4, '#a8adb4', 0.32, 1, 0.2, 0.3, 0.16);
    hub('#b0b5bb', 0.3, 1, 0.3);
    nuts(3, 0.15, '#2a2b2e');
  }
}

function drawTread(c, o, x, y, s, style) {
  both(c, o, '#1c1c1e', 0.92, 0, (k) => k.fillRect(x, y, s, s));
  if (style === 'road') {
    both(c, o, '#0d0d0e', 0.98, 0, (k) => {
      for (const u of [0.28, 0.5, 0.72]) k.fillRect(x + s * u - 1.5, y, 3, s);
      for (let i = 0; i < 8; i++) {
        k.save();
        k.translate(x, y + (i / 8) * s);
        k.fillRect(2, 2, s * 0.2, 1.5);
        k.fillRect(s * 0.78, 5, s * 0.2, 1.5);
        k.restore();
      }
    });
  } else if (style === 'knobby' || style === 'truck') {
    both(c, o, '#0a0a0b', 0.98, 0, (k) => k.fillRect(x, y, s, s));
    both(c, o, '#202023', 0.9, 0, (k) => {
      const n = style === 'knobby' ? 4 : 3;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < 3; i++) {
          const off = j % 2 ? s / 6 : 0;
          if (style === 'truck') k.fillRect(x + (i < 1 ? 1 : s * 0.55), y + j * (s / n) + 2, s * 0.44, s / n - 6);
          else k.fillRect(x + off + i * (s / 3) + 2, y + j * (s / n) + 2, s / 3 - 6, s / n - 5);
        }
      }
    });
  } else {
    both(c, o, '#121213', 0.95, 0, (k) => k.fillRect(x + s * 0.48, y, s * 0.04, s));
  }
}

function drawPlate(c, o, x, y, w, h, style, variant) {
  const bg = ['#f2f2ec', '#f3d23a', '#1e5f3b', '#141414'][style];
  const fg = ['#1d6a3c', '#151515', '#f2f2ec', '#f3d23a'][style];
  both(c, o, '#8c9096', 0.4, 0.6, (k) => {
    rrect(k, x, y, w, h, h * 0.12);
    k.fill();
  });
  both(c, o, bg, 0.35, 0, (k) => {
    rrect(k, x + 2, y + 2, w - 4, h - 4, h * 0.1);
    k.fill();
  });
  c.fillStyle = fg;
  c.strokeStyle = fg;
  c.lineWidth = 1.5;
  rrect(c, x + 4, y + 4, w - 8, h - 8, h * 0.08);
  c.stroke();
  const r = prng(17 + style * 31 + variant * 7);
  const cls = String(100 + Math.floor(r() * 899));
  const kana = 'さすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるろ'.charAt(Math.floor(r() * 30));
  const num = String(10 + Math.floor(r() * 89)) + '-' + String(10 + Math.floor(r() * 89));
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = 'bold ' + Math.round(h * 0.24) + 'px ' + FONT;
  c.fillText('無限 ' + cls, x + w * 0.5, y + h * 0.27);
  c.font = 'bold ' + Math.round(h * 0.22) + 'px ' + FONT;
  c.fillText(kana, x + w * 0.12, y + h * 0.66);
  c.font = 'bold ' + Math.round(h * 0.5) + 'px ' + FONT;
  c.fillText(num, x + w * 0.57, y + h * 0.66, w * 0.78);
  // bolts
  both(c, o, '#c0c4c9', 0.3, 1, (k) => {
    circle(k, x + w * 0.24, y + h * 0.15, 1.8);
    circle(k, x + w * 0.76, y + h * 0.15, 1.8);
  });
}

function drawText(c, x, y, w, h, str, col, opts) {
  const op = opts || {};
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let px = Math.round(h * (op.size || 0.78));
  c.font = (op.weight || '900') + ' ' + px + 'px ' + FONT;
  const tw = c.measureText(str).width;
  const maxW = w * 0.96;
  if (tw > maxW) {
    px = Math.max(6, Math.floor((px * maxW) / tw));
    c.font = (op.weight || '900') + ' ' + px + 'px ' + FONT;
  }
  if (op.outline) {
    c.lineWidth = Math.max(2, px * 0.14);
    c.strokeStyle = op.outline;
    c.lineJoin = 'round';
    c.strokeText(str, x + w / 2, y + h / 2 + px * 0.04);
  }
  c.fillStyle = col;
  c.fillText(str, x + w / 2, y + h / 2 + px * 0.04);
  c.restore();
}

/** atlas items: [name, w, h, draw(c, o, x, y, w, h)] */
function atlasItems() {
  const items = [];
  for (const st of ['sport5', 'mesh', 'steel', 'hubcap', 'deep', 'truck', 'offroad', 'turbine', 'bicycle', 'moto', 'kart']) {
    items.push(['rim_' + st, 128, 128, (c, o, x, y, w) => drawRim(c, o, x, y, w, st)]);
  }
  items.push(['crack', 256, 256, (c, o, x, y, w, h) => {
    c.fillStyle = 'rgba(150,162,170,0.62)';
    c.fillRect(x, y, w, h);
    const r = prng(99);
    c.strokeStyle = 'rgba(240,244,248,0.95)';
    c.lineCap = 'round';
    const ox = x + w * 0.42;
    const oy = y + h * 0.55;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + r() * 0.2;
      let px = ox;
      let py = oy;
      c.lineWidth = 1 + r() * 1.5;
      c.beginPath();
      c.moveTo(px, py);
      for (let s = 0; s < 6; s++) {
        const len = 12 + r() * 30;
        const aa = a + (r() - 0.5) * 0.5;
        px += Math.cos(aa) * len;
        py += Math.sin(aa) * len;
        c.lineTo(px, py);
      }
      c.stroke();
    }
    c.lineWidth = 1;
    for (let k = 1; k < 5; k++) {
      c.beginPath();
      for (let i = 0; i <= 30; i++) {
        const a = (i / 30) * Math.PI * 2;
        const rr = k * 18 + r() * 8;
        if (i === 0) c.moveTo(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr);
        else c.lineTo(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr);
      }
      c.stroke();
    }
    c.fillStyle = 'rgba(235,240,245,0.95)';
    circle(c, ox, oy, 6);
  }]);
  for (let s = 0; s < 4; s++) for (let v = 0; v < 4; v++) items.push(['plate' + s + '_' + v, 128, 64, (c, o, x, y, w, h) => drawPlate(c, o, x, y, w, h, s, v)]);
  for (const st of ['road', 'knobby', 'truck', 'bike']) items.push(['tread_' + st, 64, 64, (c, o, x, y, w) => drawTread(c, o, x, y, w, st)]);
  // ---- lenses (light material: colour = map × vertex colour; emissive = same × channel) ----
  items.push(['head_proj', 128, 64, (c, o, x, y, w, h) => {
    const g = c.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#5d646d');
    g.addColorStop(1, '#23272c');
    both(c, o, g, 0.15, 0.8, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#2b2f35', 0.1, 0.9, (k) => k.fillRect(x + 4, y + h * 0.18, w - 8, h * 0.64));
    for (const px of [0.3, 0.62]) {
      const rg = c.createRadialGradient(x + w * px, y + h * 0.5, 1, x + w * px, y + h * 0.5, h * 0.3);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.45, '#dfe9f5');
      rg.addColorStop(1, '#3b4048');
      both(c, o, rg, 0.05, 1, (k) => circle(k, x + w * px, y + h * 0.5, h * 0.27));
    }
    both(c, o, '#f4f8ff', 0.1, 0, (k) => {
      k.fillRect(x + 6, y + h * 0.84, w - 12, h * 0.08);
      k.fillRect(x + w - 12, y + h * 0.2, 5, h * 0.7);
    });
  }]);
  items.push(['head_round', 64, 64, (c, o, x, y, w) => {
    const rg = c.createRadialGradient(x + w / 2, y + w / 2, 1, x + w / 2, y + w / 2, w / 2);
    rg.addColorStop(0, '#ffffff');
    rg.addColorStop(0.3, '#e4ebf2');
    rg.addColorStop(0.75, '#8c949e');
    rg.addColorStop(1, '#4a5058');
    both(c, o, rg, 0.05, 1, (k) => k.fillRect(x, y, w, w));
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      c.beginPath();
      c.arc(x + w / 2, y + w / 2, i * 5, 0, Math.PI * 2);
      c.stroke();
    }
  }]);
  items.push(['head_square', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#7d858f', 0.08, 1, (k) => k.fillRect(x, y, w, h));
    c.strokeStyle = 'rgba(255,255,255,0.45)';
    for (let i = 0; i < w; i += 8) {
      c.beginPath();
      c.moveTo(x + i, y);
      c.lineTo(x + i, y + h);
      c.stroke();
    }
    const rg = c.createRadialGradient(x + w * 0.3, y + h / 2, 1, x + w * 0.3, y + h / 2, h * 0.45);
    rg.addColorStop(0, '#ffffff');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = rg;
    c.fillRect(x, y, w, h);
  }]);
  items.push(['tail_led', 128, 32, (c, o, x, y, w, h) => {
    both(c, o, '#4a0a0e', 0.1, 0.2, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#ff3a3a', 0.1, 0, (k) => {
      k.fillRect(x + 4, y + h * 0.22, w - 8, h * 0.16);
      k.fillRect(x + 4, y + h * 0.62, w - 8, h * 0.16);
      for (let i = 0; i < 6; i++) k.fillRect(x + 10 + i * ((w - 20) / 6), y + h * 0.4, (w - 20) / 12, h * 0.2);
    });
  }]);
  items.push(['tail_classic', 128, 32, (c, o, x, y, w, h) => {
    both(c, o, '#b5161c', 0.12, 0, (k) => k.fillRect(x, y, w, h));
    c.strokeStyle = 'rgba(80,0,0,0.6)';
    for (let i = 0; i < w; i += 6) {
      c.beginPath();
      c.moveTo(x + i, y);
      c.lineTo(x + i, y + h);
      c.stroke();
    }
    for (let j = 0; j < h; j += 6) {
      c.beginPath();
      c.moveTo(x, y + j);
      c.lineTo(x + w, y + j);
      c.stroke();
    }
  }]);
  items.push(['led', 64, 32, (c, o, x, y, w, h) => {
    both(c, o, '#9a9a9a', 0.12, 0.2, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#ffffff', 0.1, 0, (k) => {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) circle(k, x + 6 + i * 10, y + 6 + j * 10, 3.5);
    });
  }]);
  items.push(['ind', 32, 32, (c, o, x, y, w, h) => {
    both(c, o, '#ffb340', 0.1, 0, (k) => k.fillRect(x, y, w, h));
    c.strokeStyle = 'rgba(160,80,0,0.5)';
    for (let i = 0; i < w; i += 4) {
      c.beginPath();
      c.moveTo(x + i, y);
      c.lineTo(x + i, y + h);
      c.stroke();
    }
  }]);
  items.push(['gauges', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#050506', 0.3, 0, (k) => k.fillRect(x, y, w, h));
    for (const px of [0.27, 0.73]) {
      c.strokeStyle = '#8fd8ff';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x + w * px, y + h * 0.55, h * 0.36, Math.PI * 0.8, Math.PI * 2.2);
      c.stroke();
      c.fillStyle = '#ff5a3a';
      c.save();
      c.translate(x + w * px, y + h * 0.55);
      c.rotate(-0.6);
      c.fillRect(-1, -h * 0.32, 2, h * 0.32);
      c.restore();
    }
    c.fillStyle = '#8fd8ff';
    c.fillRect(x + w * 0.44, y + h * 0.3, w * 0.12, h * 0.4);
  }]);
  items.push(['taxi_sign', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#fff6d8', 0.3, 0, (k) => k.fillRect(x, y, w, h));
    drawText(c, x + 4, y + 4, w - 8, h * 0.6, 'ムゲン', '#c4161c', { size: 0.85 });
    drawText(c, x + 4, y + h * 0.62, w - 8, h * 0.34, 'TAXI', '#1d1d1f', { size: 0.9 });
  }]);
  items.push(['bus_led', 256, 32, (c, o, x, y, w, h) => {
    both(c, o, '#0a0a0a', 0.3, 0, (k) => k.fillRect(x, y, w, h));
    drawText(c, x + 2, y + 2, w * 0.2, h - 4, '12', '#ffb020', { size: 0.95 });
    drawText(c, x + w * 0.22, y + 2, w * 0.76, h - 4, '無限駅前 ゆき', '#ffb020', { size: 0.85 });
  }]);
  // ---- grilles / vents (detail material) ----
  items.push(['grille_honey', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#050506', 0.6, 0, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#24272b', 0.35, 0.4, (k) => {
      k.lineWidth = 1.6;
      for (let j = 0; j < 9; j++) {
        for (let i = 0; i < 17; i++) {
          const cx = x + i * 8 + (j % 2) * 4;
          const cy = y + j * 7 + 3;
          k.beginPath();
          for (let s = 0; s < 6; s++) {
            const a = (s / 6) * Math.PI * 2 + Math.PI / 6;
            if (s === 0) k.moveTo(cx + Math.cos(a) * 3.6, cy + Math.sin(a) * 3.6);
            else k.lineTo(cx + Math.cos(a) * 3.6, cy + Math.sin(a) * 3.6);
          }
          k.closePath();
          k.stroke();
        }
      }
    });
  }]);
  items.push(['grille_slat', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#060607', 0.6, 0, (k) => k.fillRect(x, y, w, h));
    for (let j = 0; j < 5; j++) {
      const g = c.createLinearGradient(x, y + j * 13 + 3, x, y + j * 13 + 9);
      g.addColorStop(0, '#f4f6f8');
      g.addColorStop(1, '#6c727a');
      both(c, o, g, 0.08, 1, (k) => k.fillRect(x + 2, y + j * 13 + 3, w - 4, 5));
    }
  }]);
  items.push(['grille_mesh', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#08080a', 0.6, 0, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#2c2f34', 0.4, 0.5, (k) => {
      k.lineWidth = 1.2;
      for (let i = -h; i < w; i += 6) {
        k.beginPath();
        k.moveTo(x + i, y);
        k.lineTo(x + i + h, y + h);
        k.moveTo(x + i + h, y);
        k.lineTo(x + i, y + h);
        k.stroke();
      }
    });
  }]);
  items.push(['grille_truck', 128, 64, (c, o, x, y, w, h) => {
    both(c, o, '#0a0a0b', 0.6, 0, (k) => k.fillRect(x, y, w, h));
    for (let j = 0; j < 4; j++) {
      const g = c.createLinearGradient(x, y + j * 16 + 3, x, y + j * 16 + 12);
      g.addColorStop(0, '#e9ecef');
      g.addColorStop(1, '#7b8189');
      both(c, o, g, 0.15, 1, (k) => k.fillRect(x + 3, y + j * 16 + 3, w - 6, 9));
    }
  }]);
  items.push(['vent', 64, 32, (c, o, x, y, w, h) => {
    both(c, o, '#0b0b0c', 0.6, 0, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#26282c', 0.5, 0, (k) => {
      for (let j = 2; j < h; j += 5) k.fillRect(x + 2, y + j, w - 4, 2);
    });
  }]);
  // ---- decals (alpha cut-out on the detail material) ----
  const dec = (name, w, h, str, col, opts) => items.push([name, w, h, (c, o, x, y, ww, hh) => {
    both(c, o, 'rgba(0,0,0,0)', 0.5, 0, () => {});
    o.fillStyle = ormStyle(0.4, 0);
    o.fillRect(x, y, ww, hh);
    drawText(c, x, y, ww, hh, str, col, opts);
  }]);
  dec('t_police', 256, 64, '無限県警', '#ffffff');
  dec('t_police_k', 256, 64, '無限県警', '#121214');
  dec('t_police_en', 256, 48, 'POLICE', '#ffffff', { weight: '800' });
  dec('t_110', 128, 48, '110', '#ffffff', { weight: '800' });
  dec('t_amb', 256, 64, '救急車', '#d3161c');
  dec('t_amb_sub', 256, 48, '無限市消防局', '#d3161c', { weight: '800' });
  dec('t_fire', 256, 64, '無限市消防局', '#ffffff');
  dec('t_swat', 256, 64, '機動隊', '#ffffff');
  dec('t_swat_sub', 256, 48, '無限県警察', '#ffffff', { weight: '800' });
  dec('t_taxi', 256, 48, 'ムゲン交通', '#ffffff', { outline: '#1a1a1a' });
  dec('t_bus', 256, 48, 'ムゲン市バス', '#ffffff', { outline: '#123a2a' });
  dec('t_garbage', 256, 64, '無限市 清掃局', '#123a73');
  dec('t_tow', 256, 64, '24H ロードサービス', '#141416');
  // special vehicles (models_special*.js)
  dec('t_news', 256, 64, 'ムゲンテレビ', '#ffffff');
  dec('t_news_sub', 256, 48, '報道 NEWS', '#ffffff', { weight: '800' });
  dec('t_reg', 256, 48, 'MG-4017', '#1a1c20', { weight: '800' });
  dec('t_reg_w', 256, 48, 'MG-7203', '#f4f4f0', { weight: '800' });
  dec('t_fish', 256, 64, '第八 大漁丸', '#141c2c', { weight: '900' });
  dec('t_yacht', 256, 64, 'SHIRANAMI', '#1b2a44', { weight: '700' });
  dec('t_army', 256, 64, '陸上防衛隊', '#e8e4d0', { weight: '800' });
  dec('t_tanknum', 128, 64, '2-1', '#e8e4d0', { weight: '800' });
  dec('t_mirai', 256, 48, 'MIRAI', '#e8f6ff', { weight: '700' });
  dec('t_jet', 256, 48, 'RYUSEI', '#1b2a44', { weight: '800' });
  // 大漁旗 (fishing-boat celebration flag): rising-sun rays, waves, 大漁 lettering
  items.push(['t_tairyo', 128, 80, (c, o, x, y, w, h) => {
    o.fillStyle = ormStyle(0.7, 0);
    o.fillRect(x, y, w, h);
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.fillStyle = '#f6f1e4';
    c.fillRect(x, y, w, h);
    c.fillStyle = '#d42a1e';
    for (let i = 0; i < 7; i++) {
      const a0 = i * 0.24;
      const a1 = a0 + 0.12;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a0) * w * 1.6, y + Math.sin(a0) * w * 1.6);
      c.lineTo(x + Math.cos(a1) * w * 1.6, y + Math.sin(a1) * w * 1.6);
      c.closePath();
      c.fill();
    }
    c.beginPath();
    c.arc(x, y, h * 0.3, 0, Math.PI / 2);
    c.lineTo(x, y);
    c.fill();
    c.fillStyle = '#1d4fa0';
    c.fillRect(x, y + h * 0.74, w, h * 0.26);
    c.fillStyle = '#f6f1e4';
    for (let i = 0; i < 5; i++) {
      c.beginPath();
      c.arc(x + (i + 0.5) * (w / 5), y + h * 0.8, w / 12, Math.PI, 0);
      c.fill();
    }
    c.restore();
    drawText(c, x + w * 0.15, y + h * 0.1, w * 0.8, h * 0.6, '大漁', '#151515', { weight: '900', outline: '#f6f1e4' });
  }]);
  items.push(['t_delivery', 256, 96, (c, o, x, y, w, h) => {
    o.fillStyle = ormStyle(0.4, 0);
    o.fillRect(x, y, w, h);
    c.fillStyle = '#e8352d';
    c.beginPath();
    c.moveTo(x + 10, y + h * 0.7);
    c.quadraticCurveTo(x + w * 0.2, y + h * 0.05, x + w * 0.34, y + h * 0.25);
    c.quadraticCurveTo(x + w * 0.2, y + h * 0.3, x + 10, y + h * 0.7);
    c.fill();
    drawText(c, x + w * 0.3, y + h * 0.1, w * 0.7, h * 0.62, 'ハヤテ便', '#1f4fa8');
    drawText(c, x + w * 0.3, y + h * 0.68, w * 0.7, h * 0.28, 'はやい・やさしい', '#1f4fa8', { weight: '700' });
  }]);
  items.push(['t_num', 64, 64, (c, o, x, y, w, h) => {
    o.fillStyle = ormStyle(0.4, 0);
    o.fillRect(x, y, w, h);
    c.fillStyle = '#f4f4f0';
    circle(c, x + w / 2, y + h / 2, w / 2 - 2);
    drawText(c, x, y, w, h, '7', '#111111', { size: 0.7 });
  }]);
  items.push(['badge', 64, 32, (c, o, x, y, w, h) => {
    o.fillStyle = ormStyle(0.15, 1);
    o.fillRect(x, y, w, h);
    c.fillStyle = '#dfe3e8';
    c.beginPath();
    c.ellipse(x + w / 2, y + h / 2, w * 0.4, h * 0.38, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#2a2d33';
    c.beginPath();
    c.ellipse(x + w / 2, y + h / 2, w * 0.33, h * 0.3, 0, 0, Math.PI * 2);
    c.fill();
    drawText(c, x, y, w, h, 'M', '#dfe3e8', { size: 0.6 });
  }]);
  items.push(['hazard', 128, 32, (c, o, x, y, w, h) => {
    both(c, o, '#f2c40c', 0.5, 0, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#141414', 0.5, 0, (k) => {
      for (let i = -h; i < w; i += 16) {
        k.beginPath();
        k.moveTo(x + i, y + h);
        k.lineTo(x + i + 8, y + h);
        k.lineTo(x + i + 8 + h, y);
        k.lineTo(x + i + h, y);
        k.closePath();
        k.fill();
      }
    });
  }]);
  items.push(['checker', 128, 32, (c, o, x, y, w, h) => {
    both(c, o, '#f2f2ee', 0.45, 0, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#141414', 0.45, 0, (k) => {
      for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) k.fillRect(x + i * 8, y + j * 8, 8, 8);
    });
  }]);
  items.push(['ladder', 128, 32, (c, o, x, y, w, h) => {
    o.fillStyle = ormStyle(0.3, 1);
    o.fillRect(x, y, w, h);
    c.fillStyle = '#c9cdd3';
    c.fillRect(x, y + 2, w, 4);
    c.fillRect(x, y + h - 6, w, 4);
    for (let i = 4; i < w; i += 12) c.fillRect(x + i, y + 2, 3, h - 4);
  }]);
  items.push(['chain', 64, 16, (c, o, x, y, w, h) => {
    o.fillStyle = ormStyle(0.4, 0.9);
    o.fillRect(x, y, w, h);
    c.fillStyle = '#4b4e53';
    for (let i = 0; i < w; i += 6) {
      c.fillRect(x + i, y + 4, 4, h - 8);
      c.fillStyle = i % 12 ? '#4b4e53' : '#6b6f75';
    }
  }]);
  items.push(['fins', 64, 32, (c, o, x, y, w, h) => {
    both(c, o, '#9da2a9', 0.4, 0.85, (k) => k.fillRect(x, y, w, h));
    both(c, o, '#3b3e43', 0.5, 0.6, (k) => {
      for (let j = 1; j < h; j += 5) k.fillRect(x, y + j, w, 2);
    });
  }]);
  return items;
}

/**
 * atlas() → {map, orm, rect(name) → [u0, v0, u1, v1], sw(name) → [u, v]} (built once, lazily).
 */
export function atlas() {
  if (ATLAS) return ATLAS;
  const S = 1024;
  const SH = 2048;
  // the layout is 1024 × 2048; the canvases are half that with the quality key `atlasSize` 0.5
  // (low and phones)
  const q = G.quality && G.quality.get ? G.quality.get('atlasSize') : 1;
  const k = q > 0 && q < 0.99 ? 0.5 : 1;
  const first = drawAtlas(S, SH, k);
  const rects = first.rects;
  const sws = first.sws;
  const map = new THREE.CanvasTexture(first.cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = (G.quality && G.quality.get && G.quality.get('anisotropy')) || 4;
  map.name = 'vehicle_atlas';
  const orm = new THREE.CanvasTexture(first.ov);
  orm.colorSpace = THREE.NoColorSpace;
  orm.name = 'vehicle_atlas_orm';
  // drawn once: both canvases are dropped after the upload (`image` is then a 4 × 4 stand-in) and
  // redrawn when a GPU copy is lost
  const regen = () => {
    const lostMap = !!map.source.data.__ph;
    const lostOrm = !!orm.source.data.__ph;
    if (!lostMap && !lostOrm) return;
    const d = drawAtlas(S, SH, k, lostMap && lostOrm ? '' : lostMap ? 'map' : 'orm');
    if (lostMap) restoreTexture(map, d.cv);
    if (lostOrm) restoreTexture(orm, d.ov);
  };
  manageTexture(map, { regen });
  manageTexture(orm, { regen });
  ATLAS = {
    map,
    orm,
    size: S,
    rects,
    sws,
    rect(name) {
      return rects[name] || rects.crack;
    },
    sw(name) {
      return sws[name] || sws.black;
    },
  };
  return ATLAS;
}

/** draws the atlas canvases (layout S × SH at k pixels per unit) → {cv, ov, rects, sws}; `only`: free the other canvas */
function drawAtlas(S, SH, k, only) {
  const cv = makeCanvas(S * k, SH * k);
  const ov = makeCanvas(S * k, SH * k);
  const c = cv.getContext('2d');
  const o = ov.getContext('2d');
  if (k !== 1) {
    c.scale(k, k);
    o.scale(k, k);
  }
  o.fillStyle = ormStyle(0.6, 0);
  o.fillRect(0, 0, S, SH);
  const rects = {};
  const sws = {};
  // swatches: 32 px cells
  let i = 0;
  for (const name in SW) {
    const s = SW[name];
    const x = (i % 32) * 32;
    const y = Math.floor(i / 32) * 32;
    c.clearRect(x, y, 32, 32);
    c.fillStyle = rgba(s[0], s[3]);
    c.fillRect(x, y, 32, 32);
    o.fillStyle = ormStyle(s[1], s[2]);
    o.fillRect(x, y, 32, 32);
    sws[name] = [(x + 16) / S, 1 - (y + 16) / SH];
    i++;
  }
  let y0 = Math.ceil(i / 32) * 32;
  // shelf packing of the drawn items (2 px padding)
  const items = atlasItems();
  let x = 0;
  let rowH = 0;
  for (let k = 0; k < items.length; k++) {
    const [name, w, h, draw] = items[k];
    const W = w + 4;
    const H = h + 4;
    if (x + W > S) {
      x = 0;
      y0 += rowH;
      rowH = 0;
    }
    if (y0 + H > SH) {
      console.warn('[MUGEN] vehicle atlas full at ' + name);
      rects[name] = rects.crack || [0, 0, 0.01, 0.01];
      continue;
    }
    try {
      draw(c, o, x + 2, y0 + 2, w, h);
    } catch (err) {
      // fonts / canvas features may be missing in exotic browsers: keep going
    }
    rects[name] = [(x + 2) / S, 1 - (y0 + 2 + h) / SH, (x + 2 + w) / S, 1 - (y0 + 2) / SH];
    x += W;
    rowH = Math.max(rowH, H);
  }
  if (only === 'map') ov.width = ov.height = 0;
  else if (only === 'orm') cv.width = cv.height = 0;
  return { cv, ov, rects, sws };
}

// =================================================================================================
// 4. Materials
// =================================================================================================

let NOISE = null;
/** tileable 128² RGBA value-noise texture (independent channels) for paint wear / dirt */
function noiseTex() {
  if (NOISE) return NOISE;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        let v = 0;
        let amp = 0.55;
        let f = 4;
        for (let oc = 0; oc < 4; oc++) {
          v += amp * valueNoise2p((x / N) * f, (y / N) * f, f, f, 11 + ch * 7 + oc);
          amp *= 0.5;
          f *= 2;
        }
        data[k + ch] = Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
      }
      data[k + 3] = 255;
    }
  }
  NOISE = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  NOISE.name = 'vehicle_noise';
  NOISE.wrapS = NOISE.wrapT = THREE.RepeatWrapping;
  NOISE.magFilter = THREE.LinearFilter;
  NOISE.minFilter = THREE.LinearMipmapLinearFilter;
  NOISE.generateMipmaps = true;
  NOISE.colorSpace = THREE.NoColorSpace;
  NOISE.needsUpdate = true;
  NOISE.name = 'vehicle_noise';
  return NOISE;
}

const PAINT_VS_PARS = /* glsl */ `
attribute float tone;
flat varying float vTone;
varying vec3 vObj;
#ifdef VM_LOD1
attribute vec3 vcol;
attribute float lid;
uniform float uL[16];
varying vec3 vVc;
varying float vOn;
#else
attribute vec4 edge;
varying vec4 vEdge;
#endif
`;

const PAINT_VS_MAIN = /* glsl */ `
vTone = tone;
vObj = position;
#ifdef VM_LOD1
vVc = vcol;
vOn = uL[int(lid + 0.5)];
#else
vEdge = edge;
#endif
`;

const PAINT_FS_PARS = /* glsl */ `
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec4 uDmg;
uniform vec4 uMisc;
uniform vec3 uDims;
uniform sampler2D uNoise;
flat varying float vTone;
varying vec3 vObj;
#ifdef VM_LOD1
varying vec3 vVc;
varying float vOn;
#else
varying vec4 vEdge;
#endif
`;

const PAINT_FS_COLOR = /* glsl */ `
float vmR = -1.0;
float vmM = -1.0;
float vmC = 1.0;
vec3 vmE = vec3(0.0);
float vmT = vTone;
if (vmT > 0.5) {
  if (vmT < 1.5) diffuseColor.rgb = uC2;
  else if (vmT < 2.5) diffuseColor.rgb = uC3;
#ifdef VM_LOD1
  else if (vmT < 3.5) { diffuseColor.rgb = vVc; vmR = 0.65; vmM = 0.0; vmC = 0.0; }
  else if (vmT < 4.5) { diffuseColor.rgb = vVc; vmR = 0.3; vmM = 0.9; vmC = 0.0; }
  else if (vmT < 5.5) { diffuseColor.rgb = vVc; vmR = 0.05; vmM = 0.0; vmC = 1.0; }
  else { diffuseColor.rgb = vVc * 0.55; vmR = 0.15; vmM = 0.0; vmC = 0.0; vmE = vVc * vOn * 5.0; }
#else
  else if (vmT < 3.5) { diffuseColor.rgb = vec3(0.006); vmR = 0.85; vmM = 0.0; vmC = 0.0; }
  else if (vmT < 4.5) { diffuseColor.rgb = vec3(0.018); vmR = 0.58; vmM = 0.0; vmC = 0.0; }
  else if (vmT < 5.5) { diffuseColor.rgb = vec3(0.86); vmR = 0.07; vmM = 1.0; vmC = 0.0; }
  else { diffuseColor.rgb = vec3(0.005); vmR = 0.1; vmM = 0.0; vmC = 1.0; }
#endif
}
float vmPaint = vmT < 2.5 ? 1.0 : 0.0;
#ifndef VM_LOD1
float vmD = min(min(vEdge.x, vEdge.y), min(vEdge.z, vEdge.w));
float vmFw = max(fwidth(vmD), 1e-5);
float vmLine = (1.0 - smoothstep(0.0032, 0.0032 + vmFw * 1.5, vmD)) * clamp(0.008 / vmFw, 0.0, 1.0);
diffuseColor.rgb *= 1.0 - vmLine * 0.9;
#endif
vec3 vmN0 = texture2D(uNoise, vObj.zy * 0.37 + vObj.xx * 0.11 + uMisc.w).rgb;
float vmH = clamp(vObj.y / uDims.z, 0.0, 1.0);
float vmDirt = uMisc.y * clamp(1.25 - vmH * 1.7 + (vmN0.r - 0.5) * 1.1, 0.0, 1.0);
vmDirt = max(vmDirt, uMisc.y * 0.3 * smoothstep(0.45, 0.8, vmN0.g));
vec2 vmQ = vObj.xz / uDims.yx;
float vmDm = max(max(uDmg.x * smoothstep(0.25, 0.95, vmQ.y), uDmg.y * smoothstep(0.25, 0.95, -vmQ.y)),
                 max(uDmg.z * smoothstep(0.35, 0.95, vmQ.x), uDmg.w * smoothstep(0.35, 0.95, -vmQ.x)));
vmDm = max(vmDm, uMisc.x * smoothstep(0.55, 0.95, vmH));
float vmS = texture2D(uNoise, vec2(vObj.z * 0.8 + vObj.x * 0.4, vObj.y * 9.0 + vObj.x)).r;
float vmScratch = vmPaint * step(0.02, vmDm) * smoothstep(0.0, 0.08, vmS * (0.55 + 0.7 * vmN0.b) - (1.08 - vmDm * 0.6));
diffuseColor.rgb *= 1.0 - vmDm * 0.3;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.38, 0.38, 0.4), vmScratch);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25, 0.215, 0.17) * (0.7 + 0.6 * vmN0.g), vmDirt);
float vmB = uMisc.z;
if (vmB > 0.001) {
  vec3 vmBurnt = mix(vec3(0.026, 0.023, 0.02), vec3(0.19, 0.085, 0.035), smoothstep(0.5, 0.78, vmN0.r));
  vmBurnt = mix(vmBurnt, vec3(0.1, 0.095, 0.09), smoothstep(0.62, 0.9, vmN0.b) * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, vmBurnt, vmB);
}
`;

const PAINT_FS_ROUGH = /* glsl */ `
if (vmR >= 0.0) roughnessFactor = vmR;
roughnessFactor = mix(roughnessFactor, 0.92, max(vmDirt, vmB));
roughnessFactor = mix(roughnessFactor, 0.55, clamp(vmScratch + vmDm * 0.35, 0.0, 1.0));
`;

const PAINT_FS_METAL = /* glsl */ `
if (vmM >= 0.0) metalnessFactor = vmM;
metalnessFactor = mix(metalnessFactor, 0.85, vmScratch);
metalnessFactor *= 1.0 - max(vmDirt, vmB) * 0.8;
`;

function paintCompile(shader) {
  const u = this.userData.vm;
  if (u) {
    shader.uniforms.uC2 = u.uC2;
    shader.uniforms.uC3 = u.uC3;
    shader.uniforms.uDmg = u.uDmg;
    shader.uniforms.uMisc = u.uMisc;
    shader.uniforms.uDims = u.uDims;
    shader.uniforms.uNoise = u.uNoise;
    shader.uniforms.uL = u.uL;
  }
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + PAINT_VS_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + PAINT_VS_MAIN);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + PAINT_FS_PARS)
    .replace('#include <color_fragment>', '#include <color_fragment>\n' + PAINT_FS_COLOR)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + PAINT_FS_ROUGH)
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + PAINT_FS_METAL)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vmE;')
    .replace(
      '#include <lights_physical_fragment>',
      '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= vmC * (1.0 - max(vmDirt, vmB)) * (1.0 - vmDm * 0.6);\n#endif'
    );
}

function paintKey() {
  return 'vmodel-paint-v1';
}

let paintNormal;
function paintNormalMap() {
  if (paintNormal !== undefined) return paintNormal;
  paintNormal = null;
  try {
    const cp = G.materials && G.materials.get ? G.materials.get('car_paint', { color: 0xffffff }) : null;
    if (cp && cp.normalMap) paintNormal = cp.normalMap;
  } catch (err) {
    paintNormal = null;
  }
  return paintNormal;
}

/** per-instance paint material (LOD0: clearcoat on high/ultra; LOD1: standard + lamps) */
function makePaintMaterial(lod1) {
  const level = G.quality ? G.quality.level : 'high';
  const hq = !lod1 && (level === 'high' || level === 'ultra');
  const m = hq ? new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: 0.07 }) : new THREE.MeshStandardMaterial();
  m.roughness = 0.36;
  m.metalness = 0.3;
  m.envMapIntensity = 1.15;
  if (!lod1) {
    const nm = paintNormalMap();
    if (nm) {
      m.normalMap = nm;
      m.normalScale.set(0.05, 0.05);
    }
  }
  m.name = lod1 ? 'vmodel:lod1' : 'vmodel:paint';
  if (lod1) m.defines = { VM_LOD1: '' };
  m.userData.vm = {
    uC2: { value: new THREE.Color(0x111111) },
    uC3: { value: new THREE.Color(0xffffff) },
    uDmg: { value: new THREE.Vector4(0, 0, 0, 0) },
    uMisc: { value: new THREE.Vector4(0, 0, 0, 0) },
    uDims: { value: new THREE.Vector3(2, 1, 1.5) },
    uNoise: { value: noiseTex() },
    uL: { value: new Float32Array(16) },
  };
  m.onBeforeCompile = paintCompile;
  m.customProgramCacheKey = paintKey;
  return m;
}

/** finish of a paint colour: greys / silvers are metallic, saturated colours solid-ish */
function paintFinish(hex, out) {
  _c.setHex(hex);
  const hsl = _c.getHSL({ h: 0, s: 0, l: 0 });
  let metal = 0.18;
  let rough = 0.34;
  if (hsl.s < 0.18 && hsl.l > 0.12 && hsl.l < 0.75) {
    metal = 0.62;
    rough = 0.3;
  } else if (hsl.l < 0.08) {
    metal = 0.25;
    rough = 0.26;
  } else if (hsl.l > 0.8) {
    metal = 0.08;
    rough = 0.3;
  }
  out.metal = metal;
  out.rough = rough;
  return out;
}
const _finish = { metal: 0, rough: 0 };

const SHARED = { detail: null, detailBurnt: null, glass: null, loose: null };

/** material of parts that broke off a car (colour baked per vertex; shared by all loose parts) */
function looseMaterial() {
  if (SHARED.loose) return SHARED.loose;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.22, side: THREE.DoubleSide });
  m.name = 'vmodel:loose';
  SHARED.loose = m;
  return m;
}

function detailMaterial(burnt) {
  const key = burnt ? 'detailBurnt' : 'detail';
  if (SHARED[key]) return SHARED[key];
  const A = atlas();
  const m = new THREE.MeshStandardMaterial({
    map: A.map,
    roughnessMap: A.orm,
    metalnessMap: A.orm,
    roughness: 1,
    metalness: 1,
    alphaTest: 0.5,
    envMapIntensity: 1.1,
  });
  if (burnt) {
    m.color.setHex(0x2a2622);
    m.roughness = 1;
    m.metalness = 0.3;
  }
  m.name = 'vmodel:' + key;
  SHARED[key] = m;
  return m;
}

function glassCompile(shader) {
  // premultiplied output that keeps reflections at full strength on see-through glass
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    'if (diffuseColor.a < 0.01) discard;\n' +
      'float vmFr = pow(1.0 - clamp(abs(dot(geometryNormal, geometryViewDir)), 0.0, 1.0), 4.0);\n' +
      'float vmA = min(1.0, diffuseColor.a + vmFr * 0.4);\n' +
      'gl_FragColor = vec4( totalDiffuse * vmA + totalSpecular * mix(0.5, 1.0, vmA) + totalEmissiveRadiance, vmA );'
  );
}

function glassMaterial() {
  if (SHARED.glass) return SHARED.glass;
  const A = atlas();
  const m = new THREE.MeshStandardMaterial({
    map: A.map,
    roughness: 0.03,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    envMapIntensity: 1.6,
  });
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  m.onBeforeCompile = glassCompile;
  m.customProgramCacheKey = () => 'vmodel-glass-v2';
  m.name = 'vmodel:glass';
  SHARED.glass = m;
  return m;
}

const LIGHT_VS = /* glsl */ `
attribute float lid;
uniform float uL[16];
uniform vec2 uPlate;
varying float vOn;
`;

function lightCompile(shader) {
  const u = this.userData.vm;
  if (u) {
    shader.uniforms.uL = u.uL;
    shader.uniforms.uPlate = u.uPlate;
  }
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + LIGHT_VS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOn = uL[int(lid + 0.5)];')
    .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nif (lid > 14.5) vMapUv += uPlate;\n#endif');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vOn;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vOn * 7.0;');
}

function makeLightMaterial(uL) {
  const A = atlas();
  const m = new THREE.MeshStandardMaterial({ map: A.map, vertexColors: true, roughness: 0.12, metalness: 0.1, envMapIntensity: 1.4 });
  m.userData.vm = { uL: { value: uL }, uPlate: { value: new THREE.Vector2() } };
  m.onBeforeCompile = lightCompile;
  m.customProgramCacheKey = () => 'vmodel-light-v1';
  m.name = 'vmodel:light';
  return m;
}

const GLOW_VS = /* glsl */ `
attribute float lid;
attribute vec4 gcol;
uniform float uL[16];
varying vec4 vC;
varying float vF;
varying vec2 vU;
void main() {
  vC = gcol * uL[int(lid + 0.5)];
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vF = abs(dot(n, normalize(-mv.xyz)));
  vU = uv;
  gl_Position = projectionMatrix * mv;
}
`;

const GLOW_FS = /* glsl */ `
varying vec4 vC;
varying float vF;
varying vec2 vU;
void main() {
  float k;
  if (vU.x > 3.5) {
    // beam footprint on the road (u across, v: 1 at the lamp end → 0 far): a hot spot a little
    // ahead of the bumper that widens and fades with distance
    float s = 1.0 - vU.y;
    float c = abs((vU.x - 4.0) * 2.0 - 1.0) / mix(0.42, 1.0, s);
    float along = smoothstep(0.0, 0.16, s) * pow(1.0 - smoothstep(0.12, 1.0, s), 1.6);
    float across = 1.0 - smoothstep(0.0, 1.0, c);
    k = along * across * (0.55 + 0.45 * across);
  } else if (vU.x > 1.5) k = vF * vF;
  else { float r = length(vU * 2.0 - 1.0); k = 1.0 - smoothstep(0.0, 1.0, r); k *= k; }
  gl_FragColor = vec4(vC.rgb * vC.a * k, 1.0);
}
`;

function makeGlowMaterial(uL) {
  const m = new THREE.ShaderMaterial({
    uniforms: { uL: { value: uL } },
    vertexShader: GLOW_VS,
    fragmentShader: GLOW_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
    // road pools lie a few cm over the asphalt: keep them in front of it at grazing angles
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  m.name = 'vmodel:glow';
  return m;
}

// =================================================================================================
// 5. Kit — blueprint builder
// =================================================================================================

const SLOTS = ['paint', 'detail', 'glass', 'light', 'glow', 'lod1'];
const NO_EDGE = [9, 9, 9, 9];

class Stream {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.b = [];
    this.i = [];
    this.x1 = [];
    this.x2 = [];
    this.x3 = [];
    this.count = 0;
  }
}

function sideSwap(name) {
  if (!name) return name;
  const last = name.charAt(name.length - 1);
  if (last === 'L') return name.slice(0, -1) + 'R';
  if (last === 'R') return name.slice(0, -1) + 'L';
  return name;
}

function lidSwap(lid) {
  return lid === LID.IND_L ? LID.IND_R : lid === LID.IND_R ? LID.IND_L : lid;
}

/** Euler from [x, y, z] or a number (yaw) */
function eulerOf(rot) {
  if (!rot) return _e.set(0, 0, 0);
  if (typeof rot === 'number') return _e.set(0, rot, 0);
  return _e.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, rot[3] || 'XYZ');
}

/**
 * Kit(def, lod) — collects geometry into per-material streams and bones / wheels / doors /
 * anchors, then `finish()` returns a blueprint for `instantiateKit`. Builders call the
 * primitive helpers with an options object:
 *   at [x,y,z], rot [x,y,z] | yaw, scale [x,y,z] | s, bone 'name', mirror (also add the copy
 *   mirrored across x, swapping …L / …R bone names and indicator channels),
 *   tone (paint), sw (atlas swatch), rect (atlas rect name), lid + col (light / glow),
 *   alpha (glow), pane (glass pane name), minor (skip at LOD1), only0 / only1 (LOD filter),
 *   col1 (LOD1 colour for decals that have no swatch)
 */
export class Kit {
  constructor(def, lod) {
    this.def = def;
    this.lod = lod === 1 ? 1 : 0;
    this.S = {};
    for (let i = 0; i < SLOTS.length; i++) this.S[SLOTS[i]] = new Stream();
    this.bones = [];
    this.boneMap = new Map();
    this.bone('body', null, [0, 0, 0]);
    this.wheels = [];
    this.joints = [];
    this.parts = {};
    this.anchors = [];
    this.links = [];
    this.colliders = [];
    this.panes = [];
    this.paneMap = new Map();
    this.exhausts = [];
    this.headlightPos = [];
    this.taillightPos = [];
    this.sirenPos = [];
    this.enginePos = [0, def.dims.height * 0.45, def.dims.length * 0.3];
    this.livery = { c2: 0x141416, c3: 0xffffff };
    this.plate = -1;
    this.atlas = atlas();
  }

  // ---- bones / joints / anchors ----------------------------------------------------------------

  /** bone(name, parent?, pos (model space bind position), rot?) → index (existing names are reused) */
  bone(name, parent, pos, rot, opts) {
    if (this.boneMap.has(name)) return this.boneMap.get(name);
    const pi = parent === null || parent === undefined ? -1 : this.boneIndex(parent);
    const idx = this.bones.length;
    this.bones.push({ name, parent: pi, pos: pos ? pos.slice() : [0, 0, 0], rot: rot ? rot.slice() : null, rigid: !!(opts && opts.rigid) });
    this.boneMap.set(name, idx);
    return idx;
  }

  boneIndex(name) {
    if (name === undefined || name === null) return 0;
    const i = this.boneMap.get(name);
    return i === undefined ? 0 : i;
  }

  /** bind-pose model matrix of a bone (pos / rot are absolute, in model space) */
  boneMatrix(index, out) {
    const b = this.bones[index];
    _q.setFromEuler(eulerOf(b.rot));
    return out.compose(_v.set(b.pos[0], b.pos[1], b.pos[2]), _q, _s.set(1, 1, 1));
  }

  /**
   * joint(name, bone, kind, opts) — a movable part with an `open` 0..1 accessor on the model.
   * kind: 'hinge' (rotation.y = v·max·dir; dir defaults to −1 for side 'left', +1 'right'),
   * 'slide' (out then back by opts.len), 'lift' (rotation.x = −v·max·dir: front edge up for a
   * rear-hinged bonnet; dir −1 for boots / hatches hinged at their front edge), 'scissor',
   * 'raise' (y + v·len), 'extend' (z − v·len), 'yaw' (turntable, open −1..1), 'roll'.
   * opts.door = true adds it to model.doors (opts.seat = seat index it serves).
   */
  joint(name, bone, kind, opts) {
    const o = opts || {};
    const side = o.side || null;
    const dir = o.dir !== undefined ? o.dir : side === 'left' ? -1 : 1;
    this.joints.push({ name, bone, kind, side, dir, max: o.max !== undefined ? o.max : 1.1, len: o.len || 0, door: !!o.door, seat: o.seat !== undefined ? o.seat : -1 });
  }

  /** anchor(name, bone, pos) — named Object3D (model.parts[name]) at model-space pos, child of bone */
  anchor(name, bone, pos) {
    this.anchors.push({ name, bone, pos: pos.slice() });
  }

  /** link(bone, wheelIndex, axis, ratio) — the bone's rotation[axis] follows the wheel's steer angle */
  link(bone, wheel, axis, ratio) {
    this.links.push({ bone, wheel, axis, ratio });
  }

  pane(name, zone) {
    if (this.paneMap.has(name)) return this.paneMap.get(name);
    const i = this.panes.length;
    this.panes.push({ name, zone: zone || 'front', verts: [] });
    this.paneMap.set(name, i);
    return i;
  }

  collider(shape, half, offset) {
    this.colliders.push({ shape: shape || 'box', half: half.slice(), offset: offset.slice() });
  }

  // ---- low level --------------------------------------------------------------------------------

  /** segment count for a primitive: capped at LOD1 */
  _seg(n, max1) {
    return this.lod === 1 ? Math.min(n, max1) : n;
  }

  /** resolve the target stream + per-vertex extras for a slot at this LOD (null = skip) */
  _target(slot, o) {
    if (this.lod === 1) {
      if (slot === 'glow' || o.minor || o.only0) return null;
      const t = { s: this.S.lod1, slot: 'lod1', tone: L1.FLAT, col: [0.02, 0.02, 0.02], lid: 0 };
      if (slot === 'paint') {
        const tone = o.tone || 0;
        if (tone <= 2) t.tone = tone;
        else if (tone === TONE.CHROME) {
          t.tone = L1.METAL;
          t.col = lin(0xcfd3d8);
        } else t.col = lin(0x0d0d0e);
      } else if (slot === 'detail') {
        if (o.sw && SW[o.sw]) {
          const s = SW[o.sw];
          t.tone = s[4] === L1.GLASS ? L1.GLASS : s[4] === L1.METAL ? L1.METAL : L1.FLAT;
          t.col = lin(s[0]);
          if (o.tone1 !== undefined) t.tone = o.tone1;
        } else if (o.col1 !== undefined) t.col = lin(o.col1);
        else return null;
      } else if (slot === 'glass') {
        t.tone = L1.GLASS;
        t.col = lin(0x0f151b);
      } else if (slot === 'light') {
        t.tone = L1.LENS;
        t.col = lin(o.col !== undefined ? o.col : 0xffffff);
        t.lid = o.lid || 0;
        if (o.col1 !== undefined) t.col = lin(o.col1);
      }
      return t;
    }
    if (o.only1) return null;
    const s = this.S[slot];
    return { s, slot };
  }

  /** uv for the vertex (u, v from the source geometry) */
  _uv(slot, o, u, v, px, py, pz) {
    if (o.rect) {
      const r = this.atlas.rect(o.rect);
      const uu = o.flipU ? 1 - u : u;
      const vv = o.flipV ? 1 - v : v;
      return [r[0] + uu * (r[2] - r[0]), r[1] + vv * (r[3] - r[1])];
    }
    if (o.sw) return this.atlas.sw(o.sw);
    if (slot === 'paint') return [(pz + px * 0.3) * 1.3, (py + Math.abs(px) * 0.5) * 1.3];
    if (slot === 'light') return this.atlas.sw('lens');
    if (slot === 'glass') return this.atlas.sw(o.glassSw || 'glassClear');
    return [u, v];
  }

  /**
   * add(slot, geometry, o) — appends a THREE.BufferGeometry (consumed: disposed afterwards).
   * Transform from o.at / o.rot / o.scale (or o.matrix). Returns this.
   */
  add(slot, geo, o) {
    const opts = o || {};
    if (!geo) return this;
    if (opts.matrix) _m.copy(opts.matrix);
    else {
      const sc = opts.scale;
      if (Array.isArray(sc)) _s.set(sc[0], sc[1], sc[2]);
      else if (typeof sc === 'number') _s.set(sc, sc, sc);
      else _s.set(1, 1, 1);
      const at = opts.at || [0, 0, 0];
      _q.setFromEuler(eulerOf(opts.rot));
      _m.compose(_v.set(at[0], at[1], at[2]), _q, _s);
    }
    this._addM(slot, geo, _m, opts, false);
    if (opts.mirror) {
      _m2.makeScale(-1, 1, 1);
      _m2.multiply(_m);
      this._addM(slot, geo, _m2, opts, true);
    }
    geo.dispose();
    return this;
  }

  _addM(slot, geo, M, o, mirrored) {
    const t = this._target(slot, o);
    if (!t) return;
    const s = t.s;
    const pos = geo.attributes.position;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const nor = geo.attributes.normal;
    const uva = geo.attributes.uv;
    const flip = M.determinant() < 0;
    _nm.getNormalMatrix(M);
    const boneName = mirrored ? sideSwap(o.bone) : o.bone;
    const bone = this.boneIndex(boneName);
    const lid = mirrored ? lidSwap(o.lid || 0) : o.lid || 0;
    const base = s.count;
    const n = pos.count;
    let col = null;
    if (t.slot === 'light' || t.slot === 'glow') col = lin(o.col !== undefined ? o.col : 0xffffff);
    const paneIdx = t.slot === 'glass' ? this.pane(o.pane || 'misc', o.zone) : -1;
    for (let i = 0; i < n; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      _v.set(lx, ly, lz).applyMatrix4(M);
      _n.set(nor.getX(i), nor.getY(i), nor.getZ(i)).applyMatrix3(_nm).normalize();
      s.p.push(_v.x, _v.y, _v.z);
      s.n.push(_n.x, _n.y, _n.z);
      const u = uva ? uva.getX(i) : 0;
      const v = uva ? uva.getY(i) : 0;
      const uv = t.slot === 'lod1' ? [0, 0] : this._uv(t.slot, o, u, v, _v.x, _v.y, _v.z);
      s.uv.push(uv[0], uv[1]);
      s.b.push(bone);
      if (t.slot === 'paint') {
        s.x1.push(o.tone || 0);
        const e = o.edge || NO_EDGE;
        s.x2.push(e[0], e[1], e[2], e[3]);
      } else if (t.slot === 'glass') {
        s.x1.push(paneIdx);
        s.x2.push(u, v);
        this.panes[paneIdx].verts.push(base + i);
      } else if (t.slot === 'light') {
        s.x1.push(lid);
        s.x2.push(col[0], col[1], col[2]);
      } else if (t.slot === 'glow') {
        s.x1.push(lid);
        const a = o.alphaFn ? o.alphaFn(lx, ly, lz) : o.alpha !== undefined ? o.alpha : 0.3;
        s.x2.push(col[0], col[1], col[2], a);
        if (o.cone) s.uv[s.uv.length - 2] = 2;
        else if (o.pool) s.uv[s.uv.length - 2] += 4;
      } else if (t.slot === 'lod1') {
        s.x1.push(t.tone);
        s.x2.push(t.col[0], t.col[1], t.col[2]);
        s.x3.push(t.lid);
      }
    }
    s.count += n;
    const idx = geo.index;
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        const a = idx.getX(i);
        const b = idx.getX(i + 1);
        const c = idx.getX(i + 2);
        if (flip) s.i.push(base + a, base + c, base + b);
        else s.i.push(base + a, base + b, base + c);
      }
    } else {
      for (let i = 0; i < n; i += 3) {
        if (flip) s.i.push(base + i, base + i + 2, base + i + 1);
        else s.i.push(base + i, base + i + 1, base + i + 2);
      }
    }
  }

  // ---- primitives -------------------------------------------------------------------------------

  /**
   * rbox(slot, w, h, d, r, o) — box centred at o.at with rounded edges of radius r
   * (o.seg rounding segments, default 1 = soft chamfer). o.inside flips it (interior tubs).
   */
  rbox(slot, w, h, d, r, o) {
    return this.add(slot, roundedBox(w, h, d, r, (o && o.seg) || 1, o && o.inside, o && o.open), o);
  }

  /** box(slot, w, h, d, o) — sharp box */
  box(slot, w, h, d, o) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (o && o.inside) flipGeo(g);
    return this.add(slot, g, o);
  }

  /** cyl(slot, r0 (top), r1 (bottom), len, o) — along o.axis ('x'|'y'|'z', default y); o.seg, o.open */
  cyl(slot, r0, r1, len, o) {
    const g = new THREE.CylinderGeometry(r0, r1, len, this._seg((o && o.seg) || 12, 6), 1, !!(o && o.open));
    const axis = (o && o.axis) || 'y';
    if (axis === 'x') g.rotateZ(-Math.PI / 2);
    else if (axis === 'z') g.rotateX(Math.PI / 2);
    if (o && o.inside) flipGeo(g);
    return this.add(slot, g, o);
  }

  /** sphere(slot, rx, ry, rz, o) — ellipsoid (o.ws / o.hs segments, o.phi = [start, len], o.theta) */
  sphere(slot, rx, ry, rz, o) {
    const ph = (o && o.phi) || [0, Math.PI * 2];
    const th = (o && o.theta) || [0, Math.PI];
    const g = new THREE.SphereGeometry(1, this._seg((o && o.ws) || 12, 8), this._seg((o && o.hs) || 8, 5), ph[0], ph[1], th[0], th[1]);
    g.scale(rx, ry, rz);
    return this.add(slot, g, o);
  }

  /** tube(slot, points [[x,y,z]...], radius, o) — swept tube along a polyline (o.seg sides, o.closed) */
  tube(slot, pts, radius, o) {
    const seg = this._seg((o && o.seg) || 6, 4);
    const g = sweepTube(pts, radius, seg, !!(o && o.caps));
    return this.add(slot, g, o);
  }

  /** torus(slot, R, r, o) — in the XY plane facing +Z (o.rs radial, o.ts tubular segments, o.arc) */
  torus(slot, R, r, o) {
    const g = new THREE.TorusGeometry(R, r, this._seg((o && o.rs) || 6, 3), this._seg((o && o.ts) || 16, 12), (o && o.arc) || Math.PI * 2);
    return this.add(slot, g, o);
  }

  /** quad(slot, w, h, o) — plane facing +Z (rotate with o.rot), uv 0..1 (use o.rect) */
  quad(slot, w, h, o) {
    return this.add(slot, new THREE.PlaneGeometry(w, h), o);
  }

  /** disc(slot, r, o) — circle facing +Z */
  disc(slot, r, o) {
    return this.add(slot, new THREE.CircleGeometry(r, this._seg((o && o.seg) || 12, 8)), o);
  }

  /** prism(slot, pts [[z,y]...] side outline, width, o) — side-profile extrusion across x (o.bevel) */
  prism(slot, pts, width, o) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const bevel = (o && o.bevel) || 0;
    const depth = Math.max(0.002, width - bevel * 2);
    const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: (o && o.bevelSeg) || 1, curveSegments: 4 });
    g.rotateY(-Math.PI / 2);
    g.translate(depth / 2, 0, 0);
    return this.add(slot, g, o);
  }

  /** plan(slot, pts [[x,z]...] top outline, y0, height, o) — top-view extrusion upwards */
  plan(slot, pts, y0, height, o) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], -pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], -pts[i][1]);
    shape.closePath();
    const bevel = (o && o.bevel) || 0;
    const depth = Math.max(0.002, height - bevel * 2);
    const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 4 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y0 + bevel, 0);
    return this.add(slot, g, o);
  }

  /** lathe(slot, profile [[r, a]...], o) — revolved around the X axis (a = axial position) */
  lathe(slot, profile, o) {
    const pts = [];
    for (let i = 0; i < profile.length; i++) pts.push(new THREE.Vector2(profile[i][0], profile[i][1]));
    const g = new THREE.LatheGeometry(pts, this._seg((o && o.seg) || 12, 8));
    g.rotateZ(-Math.PI / 2); // lathe axis y → x
    return this.add(slot, g, o);
  }

  // ---- glow helpers (LOD0 only) -----------------------------------------------------------------

  /**
   * cone of light from `at` along +z, dipped by `pitch` rad (+ = down towards the road / ground;
   * default 0.06), len, r0 at the lamp, r1 at the far end
   */
  glowCone(at, len, r0, r1, col, alpha, lid, pitch) {
    if (this.lod === 1) return this;
    const g = new THREE.CylinderGeometry(r0, r1, len, 10, 3, true);
    g.translate(0, len / 2, 0);
    g.rotateX(Math.PI / 2); // +y → +z
    return this.add('glow', g, {
      at,
      rot: [pitch || 0.06, 0, 0], // Rx(+p) turns +z towards −y: the beam dips
      col,
      lid,
      cone: true,
      alphaFn: (x, y, z) => alpha * Math.pow(1 - clamp01(z / len), 1.6),
    });
  }

  /**
   * ground pool (ellipse w × l) centred at `at` (y ≈ 0.03). `beam` (headlights): a beam
   * footprint instead — hot spot near the lamp end (−z), widening and fading towards +z, and the
   * far end raised by `beam` m so it stays over a road that rises ahead.
   */
  glowPool(at, w, l, col, alpha, lid, beam) {
    if (this.lod === 1) return this;
    const g = new THREE.PlaneGeometry(w, l, 1, beam ? 4 : 1);
    g.rotateX(-Math.PI / 2);
    if (beam) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, (p.getZ(i) / l + 0.5) * beam);
    }
    return this.add('glow', g, { at, col, lid, alpha, pool: !!beam });
  }

  /** halo sprite (flat quad of size s facing `dir` yaw) around a lamp */
  halo(at, s, col, alpha, lid, yaw, opts) {
    if (this.lod === 1) return this;
    const g = new THREE.PlaneGeometry(s, s * ((opts && opts.aspect) || 1));
    return this.add('glow', g, { at, rot: [0, yaw || 0, 0], col, lid, alpha, mirror: opts && opts.mirror });
  }

  // ---- body loft --------------------------------------------------------------------------------

  /**
   * loft(spec) — lofted body shell from cross-sections (mirrored across x).
   *   spec.zs        station z values (increasing, rear → front)
   *   spec.C         columns per half section
   *   spec.section(z, out) fills out[c] = [x, y] (c = 0 bottom centre … C-1 top centre, x ≥ 0)
   *   spec.creaseCols / spec.creaseZ   hard edges (normals split)
   *   spec.rules     [{z0, z1, c0, c1, slot, tone, sw, bone (…L/…R mirrored), pane, zone, lines:'zlo zhi clo chi'}]
   *                  first match wins (quad centre z, column centre); default: paint body.
   *   spec.rows1 / spec.cols1   index subsets used at LOD1
   *   spec.capFront / spec.capRear   close the ends
   */
  loft(spec) {
    const lod1 = this.lod === 1;
    const zsAll = spec.zs;
    const CA = spec.C;
    const rowsI = lod1 && spec.rows1 ? spec.rows1 : zsAll.map((z, i) => i);
    const colsI = lod1 && spec.cols1 ? spec.cols1 : Array.from({ length: CA }, (x, i) => i);
    const R = rowsI.length;
    const C = colsI.length;
    const X = new Float64Array(R * C);
    const Y = new Float64Array(R * C);
    const Z = new Float64Array(R);
    const tmp = [];
    for (let c = 0; c < CA; c++) tmp.push([0, 0]);
    for (let r = 0; r < R; r++) {
      Z[r] = zsAll[rowsI[r]];
      spec.section(Z[r], tmp);
      for (let c = 0; c < C; c++) {
        X[r * C + c] = tmp[colsI[c]][0];
        Y[r * C + c] = tmp[colsI[c]][1];
      }
    }
    // arc length along each section
    const A = new Float64Array(R * C);
    for (let r = 0; r < R; r++) {
      for (let c = 1; c < C; c++) {
        const k = r * C + c;
        A[k] = A[k - 1] + Math.hypot(X[k] - X[k - 1], Y[k] - Y[k - 1]);
      }
    }
    // crease bands
    const cc = [];
    for (let c = 1; c < C - 1; c++) if (spec.creaseCols && spec.creaseCols.indexOf(colsI[c]) >= 0) cc.push(c);
    const cr = [];
    for (let r = 1; r < R - 1; r++) {
      if (spec.creaseZ) for (let k = 0; k < spec.creaseZ.length; k++) if (Math.abs(spec.creaseZ[k] - Z[r]) < 1e-4) cr.push(r);
    }
    const bandOf = (list, i) => {
      let b = 0;
      for (let k = 0; k < list.length; k++) if (list[k] <= i) b++;
      return b;
    };
    const bandLo = (list, b) => (b === 0 ? 0 : list[b - 1]);
    const bandHi = (list, b, max) => (b >= list.length ? max : list[b]);
    const rules = spec.rules || [];
    const ruleRows = rules.map((ru) => {
      let lo = -1;
      let hi = -1;
      for (let r = 0; r < R; r++) {
        if (Z[r] >= ru.z0 - 1e-4 && lo < 0) lo = r;
        if (Z[r] <= ru.z1 + 1e-4) hi = r;
      }
      return [lo < 0 ? 0 : lo, hi < 0 ? R - 1 : hi];
    });
    const ruleCols = rules.map((ru) => {
      let lo = 0;
      let hi = C - 1;
      for (let c = 0; c < C; c++) {
        if (colsI[c] <= ru.c0) lo = c;
        if (colsI[c] >= ru.c1 && hi === C - 1) hi = c;
      }
      for (let c = C - 1; c >= 0; c--) if (colsI[c] >= ru.c1) hi = c;
      return [lo, hi];
    });
    // rule.side: 1 = left (+x) only, -1 = right only (never used for the end caps)
    const match = (zm, cm, side) => {
      for (let k = 0; k < rules.length; k++) {
        const ru = rules[k];
        if (ru.side && ru.side !== side) continue;
        if (zm >= ru.z0 && zm <= ru.z1 && cm >= ru.c0 && cm <= ru.c1) return k;
      }
      return -1;
    };
    const DEF_RULE = { slot: 'paint', tone: 0, bone: 'body' };
    const P = (r, c, side, out) => out.set(X[r * C + c] * side, Y[r * C + c], Z[r]);
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    const tc = new THREE.Vector3();
    const tz = new THREE.Vector3();
    const nrm = (r, c, side, rb, cb, out) => {
      const c0 = Math.max(c - 1, bandLo(cc, cb));
      const c1 = Math.min(c + 1, bandHi(cc, cb, C - 1));
      const r0 = Math.max(r - 1, bandLo(cr, rb));
      const r1 = Math.min(r + 1, bandHi(cr, rb, R - 1));
      P(r, c1, side, pa);
      P(r, c0, side, pb);
      tc.subVectors(pa, pb);
      P(r1, c, side, pa);
      P(r0, c, side, pb);
      tz.subVectors(pa, pb);
      out.crossVectors(tc, tz).multiplyScalar(side);
      const l = out.length();
      if (l < 1e-9) return false;
      out.multiplyScalar(1 / l);
      return true;
    };
    // vertex emitter with dedupe per (side, r, c, rule, bands)
    const vmaps = new Map();
    const q = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const nq = new THREE.Vector3();
    const face = new THREE.Vector3();
    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      for (let r = 0; r < R - 1; r++) {
        const rb = bandOf(cr, r);
        const zm = (Z[r] + Z[r + 1]) * 0.5;
        for (let c = 0; c < C - 1; c++) {
          const cb = bandOf(cc, c);
          const cm = (colsI[c] + colsI[c + 1]) * 0.5;
          const ri = match(zm, cm, side);
          const ru = ri >= 0 ? rules[ri] : DEF_RULE;
          if (ru.skip) continue;
          P(r, c, side, q[0]);
          P(r, c + 1, side, q[1]);
          P(r + 1, c + 1, side, q[2]);
          P(r + 1, c, side, q[3]);
          // skip degenerate quads
          tc.subVectors(q[2], q[0]);
          tz.subVectors(q[3], q[1]);
          face.crossVectors(tc, tz);
          if (face.lengthSq() < 1e-10) continue;
          const slot = ru.slot || 'paint';
          const bone = ru.bone ? (side < 0 ? sideSwap(ru.bone) : ru.bone) : 'body';
          const o = { tone: ru.tone || 0, sw: ru.sw, bone, pane: ru.pane ? ru.pane + (ru.sided ? (side > 0 ? 'L' : 'R') : '') : undefined, zone: ru.zone === 'side' ? (side > 0 ? 'left' : 'right') : ru.zone, glassSw: ru.glassSw };
          const t = this._target(slot, o);
          if (!t) continue;
          const s = t.s;
          const idx = [0, 0, 0, 0];
          const corners = [[r, c], [r, c + 1], [r + 1, c + 1], [r + 1, c]];
          const lines = ru.lines || '';
          const rr = ri >= 0 ? ruleRows[ri] : null;
          const rc = ri >= 0 ? ruleCols[ri] : null;
          for (let k = 0; k < 4; k++) {
            const gr = corners[k][0];
            const gc = corners[k][1];
            const key = si + '|' + gr + '|' + gc + '|' + ri + '|' + rb + '|' + cb + '|' + t.slot;
            let vi = vmaps.get(key);
            if (vi === undefined) {
              const p = q[k];
              if (!nrm(gr, gc, side, rb, cb, nq)) nq.copy(face).normalize();
              vi = s.count;
              s.p.push(p.x, p.y, p.z);
              s.n.push(nq.x, nq.y, nq.z);
              const bi = this.boneIndex(bone);
              s.b.push(bi);
              if (t.slot === 'lod1') {
                s.uv.push(0, 0);
                s.x1.push(t.tone);
                s.x2.push(t.col[0], t.col[1], t.col[2]);
                s.x3.push(0);
              } else if (t.slot === 'paint') {
                const uv = this._uv('paint', o, 0, 0, p.x, p.y, p.z);
                s.uv.push(uv[0], uv[1]);
                s.x1.push(o.tone);
                let e0 = 9;
                let e1 = 9;
                let e2 = 9;
                let e3 = 9;
                if (rr) {
                  if (lines.indexOf('zlo') >= 0) e0 = Math.abs(Z[gr] - Z[rr[0]]);
                  if (lines.indexOf('zhi') >= 0) e1 = Math.abs(Z[rr[1]] - Z[gr]);
                  if (lines.indexOf('clo') >= 0) e2 = Math.abs(A[gr * C + gc] - A[gr * C + rc[0]]);
                  if (lines.indexOf('chi') >= 0) e3 = Math.abs(A[gr * C + rc[1]] - A[gr * C + gc]);
                }
                s.x2.push(e0, e1, e2, e3);
              } else if (t.slot === 'glass') {
                const uv = this._uv('glass', o, 0, 0, p.x, p.y, p.z);
                s.uv.push(uv[0], uv[1]);
                const pi = this.pane(o.pane || 'misc', o.zone);
                s.x1.push(pi);
                const fz = rr ? (Z[gr] - Z[rr[0]]) / Math.max(1e-3, Z[rr[1]] - Z[rr[0]]) : 0.5;
                const fc = rc ? (A[gr * C + gc] - A[gr * C + rc[0]]) / Math.max(1e-3, A[gr * C + rc[1]] - A[gr * C + rc[0]]) : 0.5;
                s.x2.push(fz, fc);
                this.panes[pi].verts.push(vi);
              } else {
                const uv = this._uv(t.slot, o, 0, 0, p.x, p.y, p.z);
                s.uv.push(uv[0], uv[1]);
                if (t.slot === 'light') {
                  s.x1.push(o.lid || 0);
                  s.x2.push(1, 1, 1);
                }
              }
              s.count++;
              vmaps.set(key, vi);
            }
            idx[k] = vi;
          }
          if (side > 0) s.i.push(idx[0], idx[1], idx[2], idx[0], idx[2], idx[3]);
          else s.i.push(idx[0], idx[2], idx[1], idx[0], idx[3], idx[2]);
        }
      }
    }
    // end caps: ladder strips between mirrored columns
    const cap = (r, dir) => {
      const z = Z[r];
      for (let c = 0; c < C - 1; c++) {
        const x0 = X[r * C + c];
        const y0 = Y[r * C + c];
        const x1 = X[r * C + c + 1];
        const y1 = Y[r * C + c + 1];
        if (Math.abs(y1 - y0) < 1e-5 || (x0 < 1e-5 && x1 < 1e-5)) continue;
        const cm = (colsI[c] + colsI[c + 1]) * 0.5;
        const ri = match(z - dir * 1e-4, cm);
        const ru = ri >= 0 ? rules[ri] : DEF_RULE;
        if (ru.skip || ru.noCap) continue;
        const slot = ru.capSlot || ru.slot || 'paint';
        const o = { tone: ru.capTone !== undefined ? ru.capTone : ru.tone || 0, sw: ru.capSw || ru.sw, bone: ru.capBone || ru.bone || 'body', pane: ru.pane, zone: ru.zone };
        if (!ru.capBone && /[LR]$/.test(o.bone)) o.bone = 'body';
        const t = this._target(slot, o);
        if (!t) continue;
        const s = t.s;
        const pts = [[x0, y0], [x1, y1], [-x1, y1], [-x0, y0]];
        const base = s.count;
        const bi = this.boneIndex(o.bone);
        for (let k = 0; k < 4; k++) {
          s.p.push(pts[k][0], pts[k][1], z);
          s.n.push(0, 0, dir);
          s.b.push(bi);
          if (t.slot === 'lod1') {
            s.uv.push(0, 0);
            s.x1.push(t.tone);
            s.x2.push(t.col[0], t.col[1], t.col[2]);
            s.x3.push(0);
          } else {
            const uv = this._uv(t.slot, o, 0, 0, pts[k][0], pts[k][1], z);
            s.uv.push(uv[0], uv[1]);
            if (t.slot === 'paint') {
              s.x1.push(o.tone);
              s.x2.push(9, 9, 9, 9);
            } else if (t.slot === 'glass') {
              const pi = this.pane(o.pane || 'misc', o.zone);
              s.x1.push(pi);
              s.x2.push(0.5, 0.5);
              this.panes[pi].verts.push(base + k);
            } else if (t.slot === 'light') {
              s.x1.push(0);
              s.x2.push(1, 1, 1);
            }
          }
        }
        s.count += 4;
        // orientation: (p0, p1, p2) normal must point along dir
        const nz = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[1][1] - pts[0][1]) * (pts[2][0] - pts[0][0]);
        if (nz * dir > 0) s.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
        else s.i.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    };
    if (spec.capFront !== false) cap(R - 1, 1);
    if (spec.capRear !== false) cap(0, -1);
    return this;
  }

  // ---- wheels -----------------------------------------------------------------------------------

  /**
   * wheel(o) → index. o: {x, z, r (outer radius), w (tyre width), y (centre, default r), rim
   * (atlas rim style), rimR (rim radius / r), front, steer (bool | -1 rear steer), tread
   * ('road'|'knobby'|'truck'|'bike'), dual (twin tyres), disc (brake disc, default true),
   * caliper ('caliper'|'caliperY'|null), bike (thin round tyre, spokes both sides), seg, parent (bone the
 * pivot hangs from, e.g. a retracting landing-gear leg; default the model root)}
   */
  wheel(o) {
    const i = this.wheels.length;
    const r = o.r;
    const w = o.w;
    const x = o.x;
    const y = o.y !== undefined ? o.y : r;
    const z = o.z;
    const left = x > 0.01 ? true : x < -0.01 ? false : true;
    const sgn = x < -0.01 ? -1 : 1;
    const pivot = 'wheel' + i;
    const spin = 'spin' + i;
    const tyre = 'tyre' + i;
    this.bone(pivot, o.parent || null, [x, y, z], null, { rigid: true });
    this.bone(spin, pivot, [x, y, z], null, { rigid: true });
    this.bone(tyre, spin, [x, y, z], null, { rigid: true });
    const totalW = o.dual ? w * 2.08 : w;
    this.wheels.push({ x, y, z, radius: r, width: totalW, front: !!o.front, steer: o.steer === undefined ? !!o.front : o.steer, left, rimR: (o.rimR || 0.62) * r });
    const seg = o.seg || (this.lod === 1 ? 8 : r > 0.45 ? 16 : 14);
    if (this.lod === 1) {
      const g = new THREE.CylinderGeometry(r, r, totalW, seg, 1, false);
      g.rotateZ(-Math.PI / 2);
      this.add('detail', g, { at: [x, y, z], sw: 'rubber', bone: tyre });
      if (!o.bike) this.add('detail', new THREE.CircleGeometry(r * 0.62, 6).rotateY(Math.PI / 2), { at: [x + sgn * (totalW / 2 + 0.005), y, z], scale: [sgn, 1, 1], sw: o.rim === 'steel' || o.rim === 'offroad' ? 'darkAlloy' : 'alloy', bone: spin });
      return i;
    }
    const rimR = (o.rimR || 0.62) * r;
    const tyreSet = (ax, mirrorRim) => {
      // tyre in local coords: axis = +x (outer face at +x), centred at (ax, 0, 0)
      const hw = w / 2;
      // LatheGeometry normal = (dy, −dx) of the profile: point order keeps it pointing outwards
      const prof = o.bike
        ? [[rimR * 0.98, -hw * 0.5], [rimR + (r - rimR) * 0.5, -hw], [r, 0], [rimR + (r - rimR) * 0.5, hw], [rimR * 0.98, hw * 0.5]]
        : [[r, hw * 0.74], [r - (r - rimR) * 0.12, hw * 0.92], [rimR + (r - rimR) * 0.55, hw], [rimR * 0.99, hw * 0.86]];
      const side = new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), seg);
      side.rotateZ(-Math.PI / 2);
      side.translate(ax, 0, 0);
      this.add('detail', side, { at: [x, y, z], scale: [sgn, 1, 1], sw: 'tyreSide', bone: tyre });
      if (!o.bike) {
        // inner sidewall (rarely seen): one flat band
        const inner = new THREE.LatheGeometry([new THREE.Vector2(rimR * 0.99, -hw * 0.86), new THREE.Vector2(r, -hw * 0.74)], seg);
        inner.rotateZ(-Math.PI / 2);
        inner.translate(ax, 0, 0);
        this.add('detail', inner, { at: [x, y, z], scale: [sgn, 1, 1], sw: 'tyreSide', bone: tyre });
        // tread band: per segment uv tiles
        this.add('detail', treadBand(r, hw * 0.74, seg, ax), { at: [x, y, z], scale: [sgn, 1, 1], rect: 'tread_' + (o.tread || 'road'), bone: tyre });
      }
      // rim barrel (seen through the spokes) and back plate
      const barrel = new THREE.CylinderGeometry(rimR * 0.97, rimR * 0.97, w * 0.9, seg, 1, true);
      barrel.rotateZ(-Math.PI / 2);
      flipGeo(barrel);
      barrel.translate(ax - w * 0.04, 0, 0);
      this.add('detail', barrel, { at: [x, y, z], scale: [sgn, 1, 1], sw: o.bike ? 'alloy' : 'darkAlloy', bone: spin, minor: true });
      if (mirrorRim) {
        const back = new THREE.CircleGeometry(rimR * 0.97, seg);
        back.rotateY(Math.PI / 2);
        back.translate(ax, 0, 0);
        this.add('detail', back, { at: [x, y, z], scale: [-sgn, 1, 1], rect: 'rim_' + (o.rim || 'sport5'), bone: spin });
      }
    };
    if (o.dual) {
      tyreSet(w * 0.54, false);
      tyreSet(-w * 0.54, false);
    } else tyreSet(0, !!o.bike);
    // rim face (spoke texture, alpha cut-out), slightly dished
    const face = rimFace(rimR, seg, o.dual ? w * 1.0 : w * 0.3, o.bike ? 0.004 : rimR * 0.08);
    this.add('detail', face, { at: [x, y, z], scale: [sgn, 1, 1], rect: 'rim_' + (o.rim || 'sport5'), bone: spin });
    // brake disc + caliper
    if (o.disc !== false && !o.dual) {
      const dr = rimR * (o.bike ? 0.55 : 0.78);
      const d = new THREE.CircleGeometry(dr, 10);
      d.rotateY(Math.PI / 2);
      d.translate(o.bike ? w * 0.4 : -w * 0.05, 0, 0);
      this.add('detail', d, { at: [x, y, z], scale: [sgn, 1, 1], sw: 'disc', bone: spin, minor: true });
      if (o.caliper !== null) {
        const cg = new THREE.BoxGeometry(0.05, dr * 0.55, dr * 0.32);
        cg.translate(o.bike ? w * 0.4 : -w * 0.05, dr * 0.8, -dr * 0.2);
        this.add('detail', cg, { at: [x, y, z], scale: [sgn, 1, 1], sw: o.caliper || 'darkAlloy', bone: pivot, minor: true });
      }
    }
    return i;
  }

  // ---- finish -----------------------------------------------------------------------------------

  /** finish() → blueprint for instantiateKit */
  finish() {
    const lod = this.lod;
    const geos = {};
    let tris = 0;
    let glowTris = 0;
    for (let i = 0; i < SLOTS.length; i++) {
      const name = SLOTS[i];
      const g = streamGeometry(this.S[name], name, name !== 'glow' && name !== 'lod1');
      geos[name] = g;
      if (g && name === 'glow') glowTris += g.index.count / 3;
      else if (g) tris += g.index.count / 3;
    }
    // bounds (generous: doors and bonnet may open)
    const d = this.def.dims;
    const box = new THREE.Box3(new THREE.Vector3(-d.width / 2 - 1.2, -0.1, -d.length / 2 - 0.4), new THREE.Vector3(d.width / 2 + 1.2, d.height + 0.8, d.length / 2 + 0.4));
    for (const k of ['paint', 'detail', 'lod1']) {
      if (geos[k]) {
        geos[k].computeBoundingBox();
        box.union(geos[k].boundingBox);
      }
    }
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // the glow mesh keeps its true bounding sphere (culling) but reports the body box, so
    // Box3.setFromObject(model.group) frames the vehicle and not its light cones
    if (geos.glow) {
      geos.glow.computeBoundingSphere();
      geos.glow.boundingBox = box.clone();
    }
    const inverses = [];
    for (let i = 0; i < this.bones.length; i++) inverses.push(this.boneMatrix(i, new THREE.Matrix4()).invert());
    const panes = this.panes.map((p) => ({ name: p.name, zone: p.zone, verts: new Uint32Array(p.verts) }));
    let drawCalls = 0;
    for (const k of ['paint', 'detail', 'glass', 'light', 'lod1']) if (geos[k]) drawCalls++;
    return {
      kit: true,
      def: this.def,
      lod,
      geos,
      tris,
      glowTris,
      drawCalls,
      bones: this.bones,
      inverses,
      rigid: this.bones.map((b) => b.rigid),
      wheels: this.wheels,
      joints: this.joints,
      anchors: this.anchors,
      links: this.links,
      parts: this.parts,
      panes,
      colliders: this.colliders,
      seats: this.def.seats,
      exhausts: this.exhausts,
      headlightPos: this.headlightPos,
      taillightPos: this.taillightPos,
      sirenPos: this.sirenPos,
      enginePos: this.enginePos,
      livery: this.livery,
      plate: this.plate,
      box,
      sphere,
      dims: [d.length / 2, d.width / 2, d.height],
    };
  }
}

/** flip winding + normals of an indexed / non-indexed geometry in place (inside-out) */
function flipGeo(g) {
  const idx = g.index;
  if (idx) {
    const a = idx.array;
    for (let i = 0; i < a.length; i += 3) {
      const t = a[i + 1];
      a[i + 1] = a[i + 2];
      a[i + 2] = t;
    }
  }
  const n = g.attributes.normal;
  if (n) for (let i = 0; i < n.array.length; i++) n.array[i] = -n.array[i];
  return g;
}

/** rounded box geometry (indexed), edge radius r, `seg` rounding steps */
function roundedBox(w, h, d, r, seg, inside, open) {
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  const rr = Math.max(0, Math.min(r, hx * 0.98, hy * 0.98, hz * 0.98));
  const coords = (half) => {
    const out = [-half];
    for (let i = 1; i <= seg; i++) out.push(-half + (rr * i) / seg);
    for (let i = seg; i >= 1; i--) out.push(half - (rr * i) / seg);
    out.push(half);
    return out;
  };
  const cx = coords(hx);
  const cy = coords(hy);
  const cz = coords(hz);
  const pos = [];
  const nor = [];
  const uv = [];
  const ind = [];
  const ix = hx - rr;
  const iy = hy - rr;
  const iz = hz - rr;
  const push = (x, y, z, fx, fy, fz, u, v) => {
    const px = Math.max(-ix, Math.min(ix, x));
    const py = Math.max(-iy, Math.min(iy, y));
    const pz = Math.max(-iz, Math.min(iz, z));
    let dx = x - px;
    let dy = y - py;
    let dz = z - pz;
    const l = Math.hypot(dx, dy, dz);
    if (l > 1e-9 && rr > 0) {
      dx /= l;
      dy /= l;
      dz /= l;
      pos.push(px + dx * rr, py + dy * rr, pz + dz * rr);
      nor.push(dx, dy, dz);
    } else {
      pos.push(x, y, z);
      nor.push(fx, fy, fz);
    }
    uv.push(u, v);
  };
  // faces: [axis u values, axis v values, mapping fn]
  const faces = [
    [cz, cy, (a, b) => [hx, b, -a], [1, 0, 0], 'px'],
    [cz, cy, (a, b) => [-hx, b, a], [-1, 0, 0], 'nx'],
    [cx, cz, (a, b) => [a, hy, -b], [0, 1, 0], 'py'],
    [cx, cz, (a, b) => [a, -hy, b], [0, -1, 0], 'ny'],
    [cx, cy, (a, b) => [a, b, hz], [0, 0, 1], 'pz'],
    [cx, cy, (a, b) => [-a, b, -hz], [0, 0, -1], 'nz'],
  ];
  for (let f = 0; f < faces.length; f++) {
    const [U, V, map, fn, name] = faces[f];
    if (open && open.indexOf(name) >= 0) continue;
    const base = pos.length / 3;
    const nu = U.length;
    const nv = V.length;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const p = map(U[i], V[j]);
        push(p[0], p[1], p[2], fn[0], fn[1], fn[2], i / (nu - 1), j / (nv - 1));
      }
    }
    for (let j = 0; j < nv - 1; j++) {
      for (let i = 0; i < nu - 1; i++) {
        const a = base + j * nu + i;
        const b = a + 1;
        const c = a + nu + 1;
        const e = a + nu;
        ind.push(a, b, c, a, c, e);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  // orientation check of the +x face (a,b,c) must face +x
  if (inside) flipGeo(g);
  return g;
}

/** swept tube along a polyline (parallel-transport-ish frames), radius r, `seg` sides */
function sweepTube(pts, r, seg, caps) {
  const P = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const n = P.length;
  const pos = [];
  const nor = [];
  const ind = [];
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  let prevN = null;
  for (let i = 0; i < n; i++) {
    if (i === 0) T.subVectors(P[1], P[0]);
    else if (i === n - 1) T.subVectors(P[n - 1], P[n - 2]);
    else T.subVectors(P[i + 1], P[i - 1]);
    T.normalize();
    if (!prevN) {
      N.set(0, 1, 0);
      if (Math.abs(T.dot(N)) > 0.9) N.set(1, 0, 0);
    } else N.copy(prevN);
    B.crossVectors(T, N).normalize();
    N.crossVectors(B, T).normalize();
    prevN = N.clone();
    const rad = Array.isArray(r) ? r[i] : r;
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const cx = Math.cos(a);
      const sy = Math.sin(a);
      const nx = N.x * cx + B.x * sy;
      const ny = N.y * cx + B.y * sy;
      const nz = N.z * cx + B.z * sy;
      pos.push(P[i].x + nx * rad, P[i].y + ny * rad, P[i].z + nz * rad);
      nor.push(nx, ny, nz);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let s = 0; s < seg; s++) {
      const a = i * seg + s;
      const b = i * seg + ((s + 1) % seg);
      const c = (i + 1) * seg + ((s + 1) % seg);
      const d = (i + 1) * seg + s;
      ind.push(a, d, c, a, c, b);
    }
  }
  if (caps) {
    for (const [i, dir] of [[0, -1], [n - 1, 1]]) {
      const base = pos.length / 3;
      const t = i === 0 ? P[1].clone().sub(P[0]).normalize() : P[n - 1].clone().sub(P[n - 2]).normalize();
      pos.push(P[i].x, P[i].y, P[i].z);
      nor.push(t.x * dir, t.y * dir, t.z * dir);
      for (let s = 0; s < seg; s++) {
        pos.push(pos[(i * seg + s) * 3], pos[(i * seg + s) * 3 + 1], pos[(i * seg + s) * 3 + 2]);
        nor.push(t.x * dir, t.y * dir, t.z * dir);
      }
      for (let s = 0; s < seg; s++) {
        const a = base + 1 + s;
        const b = base + 1 + ((s + 1) % seg);
        if (dir > 0) ind.push(base, b, a);
        else ind.push(base, a, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(ind);
  return g;
}

/** tyre tread band: cylinder of radius r over axial ±hw, one uv tile per segment */
function treadBand(r, hw, seg, ax) {
  const pos = [];
  const nor = [];
  const uv = [];
  const ind = [];
  for (let s = 0; s < seg; s++) {
    const a0 = (s / seg) * Math.PI * 2;
    const a1 = ((s + 1) / seg) * Math.PI * 2;
    const base = pos.length / 3;
    for (const [a, v] of [[a0, 0], [a1, 1]]) {
      const cy = Math.cos(a);
      const sz = Math.sin(a);
      pos.push(ax - hw, cy * r, sz * r, ax + hw, cy * r, sz * r);
      nor.push(0, cy, sz, 0, cy, sz);
      uv.push(0, v, 1, v);
    }
    ind.push(base, base + 2, base + 3, base, base + 3, base + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  // outward winding check: normal (0, cy, sz); triangle (base, base+2, base+3)
  return g;
}

/** dished rim face facing +x at axial offset `ax`, planar uv over the rim rect */
function rimFace(R, seg, ax, dish) {
  const pos = [ax + dish, 0, 0];
  const nor = [1, 0, 0];
  const uv = [0.5, 0.5];
  const ind = [];
  for (let s = 0; s <= seg; s++) {
    const a = (s / seg) * Math.PI * 2;
    const y = Math.cos(a);
    const z = Math.sin(a);
    pos.push(ax, y * R, z * R);
    nor.push(0.92, y * 0.38, z * 0.38);
    uv.push(0.5 + z * 0.5, 0.5 + y * 0.5);
  }
  for (let s = 0; s < seg; s++) ind.push(0, s + 1, s + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  // ensure the face points +x: (0, 1, 2) cross must be +x
  const p0 = new THREE.Vector3(pos[0], pos[1], pos[2]);
  const p1 = new THREE.Vector3(pos[3], pos[4], pos[5]);
  const p2 = new THREE.Vector3(pos[6], pos[7], pos[8]);
  const c = new THREE.Vector3().crossVectors(p1.sub(p0), p2.sub(p0));
  if (c.x < 0) flipGeoWinding(g);
  return g;
}

function flipGeoWinding(g) {
  const a = g.index.array;
  for (let i = 0; i < a.length; i += 3) {
    const t = a[i + 1];
    a[i + 1] = a[i + 2];
    a[i + 2] = t;
  }
}

function streamGeometry(s, kind, skinned) {
  if (!s.count) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(s.p), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(s.n), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(s.uv), 2));
  if (skinned) {
    const si = new Uint16Array(s.count * 4);
    const sw = new Float32Array(s.count * 4);
    for (let i = 0; i < s.count; i++) {
      si[i * 4] = s.b[i];
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  }
  if (kind === 'paint') {
    g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(s.x1), 1));
    g.setAttribute('edge', new THREE.BufferAttribute(new Float32Array(s.x2), 4));
  } else if (kind === 'glass') {
    g.setAttribute('pane', new THREE.BufferAttribute(new Float32Array(s.x1), 1));
    g.setAttribute('puv', new THREE.BufferAttribute(new Float32Array(s.x2), 2));
  } else if (kind === 'light') {
    g.setAttribute('lid', new THREE.BufferAttribute(new Float32Array(s.x1), 1));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(s.x2), 3));
  } else if (kind === 'glow') {
    g.setAttribute('lid', new THREE.BufferAttribute(new Float32Array(s.x1), 1));
    g.setAttribute('gcol', new THREE.BufferAttribute(new Float32Array(s.x2), 4));
  } else if (kind === 'lod1') {
    g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(s.x1), 1));
    g.setAttribute('vcol', new THREE.BufferAttribute(new Float32Array(s.x2), 3));
    g.setAttribute('lid', new THREE.BufferAttribute(new Float32Array(s.x3), 1));
  }
  g.setIndex(new THREE.BufferAttribute(s.count > 65535 ? new Uint32Array(s.i) : new Uint16Array(s.i), 1));
  g.name = 'vmodel:' + kind;
  return g;
}

// =================================================================================================
// 6. Damage deformation (per instance, LOD0)
// =================================================================================================

function displace(p, D, out) {
  // D = {hl, hw, h, belt, f, r, l, rt, roof, seed, zc, yc, zc2}
  let dx = 0;
  let dy = 0;
  let dz = 0;
  const nx = valueNoise3(p.x * 3.1, p.y * 3.1, p.z * 3.1, D.seed);
  const ny = valueNoise3(p.x * 2.3 + 7, p.y * 2.3, p.z * 2.3, D.seed + 1);
  if (D.f > 0) {
    const crumple = 0.35 + 0.5 * D.f;
    const t = (p.z - (D.hl - crumple)) / crumple;
    if (t > 0) {
      const k = D.f * t * t;
      dz -= k * 0.4 * (0.75 + 0.25 * nx);
      dx += nx * k * 0.07 - Math.sign(p.x) * k * 0.09 * smooth(D.hw * 0.4, D.hw, Math.abs(p.x));
      dy += ny * k * 0.06 + (p.y > D.belt - 0.05 ? k * 0.07 * (0.5 + 0.5 * Math.sin(p.z * 14 + D.seed)) : -k * 0.03);
    }
  }
  if (D.r > 0) {
    const crumple = 0.3 + 0.45 * D.r;
    const t = (-p.z - (D.hl - crumple)) / crumple;
    if (t > 0) {
      const k = D.r * t * t;
      dz += k * 0.35 * (0.75 + 0.25 * nx);
      dx += nx * k * 0.06 - Math.sign(p.x) * k * 0.07 * smooth(D.hw * 0.4, D.hw, Math.abs(p.x));
      dy += ny * k * 0.05;
    }
  }
  const sideDent = (amt, sgn, zc) => {
    if (amt <= 0 || p.x * sgn <= 0) return;
    const t = smooth(D.hw * 0.45, D.hw, Math.abs(p.x));
    if (t <= 0) return;
    const gz = (p.z - zc) / (0.55 + 0.5 * amt);
    const gy = (p.y - D.yc) / 0.38;
    const g = Math.exp(-(gz * gz + gy * gy));
    dx -= sgn * amt * t * (0.17 * g + 0.035 + 0.03 * nx);
    dy += amt * t * g * 0.03 * ny;
  };
  sideDent(D.l, 1, D.zc);
  sideDent(D.rt, -1, D.zc2);
  if (D.roof > 0 && p.y > D.belt) {
    const t = smooth(D.belt, D.h, p.y);
    const fz = 1 - 0.5 * Math.min(1, Math.abs(p.z) / D.hl);
    dy -= D.roof * t * 0.3 * fz * (0.8 + 0.2 * nx);
    dx -= Math.sign(p.x) * D.roof * t * 0.05;
  }
  const g = (D.f + D.r + D.l + D.rt + D.roof) * 0.2;
  if (g > 0) {
    dx += nx * g * 0.015;
    dy += ny * g * 0.012;
  }
  out.set(p.x + dx, p.y + dy, p.z + dz);
  return out;
}

// =================================================================================================
// 7. Instantiation
// =================================================================================================

function pickColor(def, seed) {
  const cols = def.colors && def.colors.length ? def.colors : [0xcccccc];
  return cols[seed % cols.length];
}

/**
 * instantiateKit(bp, {color, color2, color3, seed}) → vehicle model object (ARCHITECTURE §10.1).
 * @param {object} bp blueprint from Kit.finish()
 * @param {object} [opts]
 */
export function instantiateKit(bp, opts) {
  const o = opts || {};
  const def = bp.def;
  const lod = bp.lod;
  const seed = o.seed !== undefined && o.seed !== null ? o.seed >>> 0 : (Math.random() * 0xffffffff) >>> 0;
  let color = o.color !== undefined && o.color !== null ? o.color : pickColor(def, seed);
  const group = new THREE.Group();
  group.name = 'vehicle:' + def.id;

  // ---- bones ----
  const bones = [];
  for (let i = 0; i < bp.bones.length; i++) {
    const b = bp.bones[i];
    const bone = new THREE.Bone();
    bone.name = b.name;
    // local transform = parentBind⁻¹ · bind (bind positions / rotations are absolute)
    _q.setFromEuler(eulerOf(b.rot));
    _m.compose(_v.set(b.pos[0], b.pos[1], b.pos[2]), _q, _s.set(1, 1, 1));
    if (b.parent >= 0) _m.premultiply(bp.inverses[b.parent]);
    _m.decompose(bone.position, bone.quaternion, bone.scale);
    (b.parent >= 0 ? bones[b.parent] : group).add(bone);
    bones.push(bone);
  }
  const boneByName = (n) => {
    for (let i = 0; i < bones.length; i++) if (bones[i].name === n) return bones[i];
    return null;
  };

  // ---- uniforms / materials ----
  const uL = new Float32Array(16);
  let skeleton = null;
  const meshes = [];
  const owned = { mats: [], geos: [] };
  let paintMat = null;
  let lightMat = null;
  let glowMesh = null;
  let paintMesh = null;
  let detailMesh = null;
  let glassMesh = null;
  let lightMesh = null;
  const geos = bp.geos;

  const fitMesh = (m) => {
    m.boundingBox = bp.box;
    m.boundingSphere = bp.sphere;
  };
  if (lod === 0) {
    skeleton = new THREE.Skeleton(bones, bp.inverses);
    const skinned = (geo, mat, shadow) => {
      if (!geo) return null;
      const m = new THREE.SkinnedMesh(geo, mat);
      m.bind(skeleton, IDENTITY);
      fitMesh(m);
      m.castShadow = shadow;
      m.receiveShadow = true;
      group.add(m);
      meshes.push(m);
      return m;
    };
    paintMat = makePaintMaterial(false);
    owned.mats.push(paintMat);
    paintMesh = skinned(geos.paint, paintMat, true);
    detailMesh = skinned(geos.detail, detailMaterial(false), true);
    glassMesh = skinned(geos.glass, glassMaterial(), false);
    if (glassMesh) glassMesh.renderOrder = 2;
    if (geos.light) {
      lightMat = makeLightMaterial(uL);
      owned.mats.push(lightMat);
      lightMesh = skinned(geos.light, lightMat, false);
    }
    if (geos.glow) {
      const gm = makeGlowMaterial(uL);
      owned.mats.push(gm);
      glowMesh = new THREE.Mesh(geos.glow, gm);
      glowMesh.castShadow = false;
      glowMesh.receiveShadow = false;
      glowMesh.renderOrder = 3;
      glowMesh.visible = false;
      glowMesh.frustumCulled = true;
      glowMesh.name = 'glow';
      group.add(glowMesh);
    }
  } else {
    paintMat = makePaintMaterial(true);
    paintMat.userData.vm.uL.value = uL;
    owned.mats.push(paintMat);
    if (geos.lod1) {
      paintMesh = new THREE.Mesh(geos.lod1, paintMat);
      paintMesh.castShadow = true;
      paintMesh.receiveShadow = true;
      group.add(paintMesh);
      meshes.push(paintMesh);
    }
  }
  const U = paintMat.userData.vm;
  U.uDims.value.set(bp.dims[0], bp.dims[1], bp.dims[2]);
  U.uMisc.value.w = (seed % 997) / 97;
  const liv = bp.livery || {};
  U.uC2.value.setHex(o.color2 !== undefined ? o.color2 : liv.c2 !== undefined ? liv.c2 : 0x141416);
  U.uC3.value.setHex(o.color3 !== undefined ? o.color3 : liv.c3 !== undefined ? liv.c3 : 0xffffff);
  if (lightMat && bp.plate >= 0) {
    // per-instance plate variant: shift within the 4 variants of the style
    const A = atlas();
    const r0 = A.rect('plate' + bp.plate + '_0');
    const v = seed % 4;
    const rv = A.rect('plate' + bp.plate + '_' + v);
    lightMat.userData.vm.uPlate.value.set(rv[0] - r0[0], rv[1] - r0[1]);
  }

  // ---- wheels ----
  const wheels = [];
  for (let i = 0; i < bp.wheels.length; i++) {
    const w = bp.wheels[i];
    const pivot = boneByName('wheel' + i);
    const spin = boneByName('spin' + i);
    const tyre = boneByName('tyre' + i);
    wheels.push({ pivot, spin, tyre, radius: w.radius, width: w.width, pos: { x: w.x, y: w.y, z: w.z }, front: w.front, left: w.left, steer: w.steer, popped: false, rimRadius: w.rimR });
  }

  // ---- joints (doors, bonnet, boot, ladders …) ----
  const joints = {};
  const doors = [];
  for (let i = 0; i < bp.joints.length; i++) {
    const j = bp.joints[i];
    const bone = boneByName(j.bone);
    if (!bone) continue;
    const base = bone.position.clone();
    const baseRot = bone.rotation.clone();
    const jo = { name: j.name, pivot: bone, side: j.side, kind: j.kind, seat: j.seat, _open: 0 };
    const out = j.side === 'right' ? -1 : 1;
    const apply = (v) => {
      const s = j.dir;
      if (j.kind === 'hinge') bone.rotation.y = baseRot.y + v * j.max * s;
      else if (j.kind === 'slide') {
        bone.position.set(base.x + out * Math.min(1, v * 5) * 0.08, base.y, base.z - v * j.len);
      } else if (j.kind === 'lift') bone.rotation.x = baseRot.x - v * j.max * s;
      else if (j.kind === 'scissor') {
        bone.rotation.x = baseRot.x + v * j.max;
        bone.rotation.y = baseRot.y - v * 0.15 * out;
      } else if (j.kind === 'raise') bone.position.y = base.y + v * j.len;
      else if (j.kind === 'extend') bone.position.z = base.z - v * j.len;
      else if (j.kind === 'yaw') bone.rotation.y = baseRot.y + v * j.max;
      else if (j.kind === 'roll') bone.rotation.z = baseRot.z + v * j.max * s;
    };
    Object.defineProperty(jo, 'open', {
      enumerable: true,
      get() {
        return jo._open;
      },
      set(v) {
        const x = typeof v === 'number' && v === v ? (j.kind === 'yaw' ? Math.max(-1, Math.min(1, v)) : clamp01(v)) : 0;
        jo._open = x;
        apply(x);
      },
    });
    joints[j.name] = jo;
    if (j.door) doors.push(jo);
  }

  // ---- parts / anchors / steering links ----
  const parts = { body: paintMesh, glass: glassMesh ? [glassMesh] : [], detail: detailMesh, lights: lightMesh, glow: glowMesh };
  for (let i = 0; i < bones.length; i++) {
    const n = bones[i].name;
    if (!/^(wheel|spin|tyre)\d+$/.test(n) && n !== 'body') parts[n] = bones[i];
  }
  for (let i = 0; i < bp.anchors.length; i++) {
    const a = bp.anchors[i];
    const bi = bp.bones.findIndex((b) => b.name === a.bone);
    const parent = bi >= 0 ? bones[bi] : bones[0];
    const node = new THREE.Object3D();
    node.name = a.name;
    // local position from the bone's inverse bind matrix
    _v.set(a.pos[0], a.pos[1], a.pos[2]).applyMatrix4(bp.inverses[bi >= 0 ? bi : 0]);
    node.position.copy(_v);
    parent.add(node);
    parts[a.name] = node;
  }
  for (let i = 0; i < bp.links.length; i++) {
    const L = bp.links[i];
    const bone = boneByName(L.bone);
    const w = wheels[L.wheel];
    if (!bone || !w) continue;
    const baseRot = bone.rotation.clone();
    const ax = L.axis;
    const ratio = L.ratio;
    bone.updateMatrix = function updateLinked() {
      this.rotation[ax] = baseRot[ax] + w.pivot.rotation.y * ratio;
      THREE.Object3D.prototype.updateMatrix.call(this);
    };
  }

  const lights = { head: false, tail: false, brake: false, reverse: false, indL: false, indR: false, siren: false, interior: false, high: false };
  // builders may declare extra lamp keys (bp.extraLights) and recompute channels (bp.lightHook)
  if (bp.extraLights) for (const k in bp.extraLights) lights[k] = bp.extraLights[k];
  const damage = { front: 0, rear: 0, left: 0, right: 0, roof: 0 };
  const applied = { front: 0, rear: 0, left: 0, right: 0, roof: 0 };
  const paneState = new Uint8Array(bp.panes.length);
  let disposed = false;
  let deformed = null; // {paint, detail, glass, light} per-instance geometries
  let glassUV = null; // per-instance glass geometry (uv edits)
  const rnd = prng(seed ^ 0x9e3779b9);
  const D = {
    hl: bp.dims[0], hw: bp.dims[1], h: bp.dims[2], belt: def.dims.height * 0.55, f: 0, r: 0, l: 0, rt: 0, roof: 0,
    seed: seed % 1000, zc: (rnd() - 0.5) * bp.dims[0], zc2: (rnd() - 0.5) * bp.dims[0], yc: def.dims.height * 0.42,
  };

  function setFinish(hex) {
    paintFinish(hex, _finish);
    paintMat.metalness = _finish.metal;
    paintMat.roughness = _finish.rough;
  }
  paintMat.color.setHex(color);
  setFinish(color);

  // ---- glass panes ----
  function ensureGlassGeo() {
    if (glassUV || !glassMesh) return glassUV;
    const base = glassMesh.geometry;
    const g = new THREE.BufferGeometry();
    for (const k in base.attributes) g.setAttribute(k, k === 'uv' ? base.attributes.uv.clone() : base.attributes[k]);
    g.setIndex(base.index);
    g.boundingBox = base.boundingBox;
    g.boundingSphere = base.boundingSphere;
    glassMesh.geometry = g;
    glassUV = g;
    owned.geos.push(g);
    return g;
  }
  function setPane(i, stage) {
    if (!glassMesh || i < 0 || i >= paneState.length) return;
    const st = Math.max(0, Math.min(2, stage | 0));
    if (paneState[i] === st) return;
    paneState[i] = st;
    const g = ensureGlassGeo();
    const uv = g.attributes.uv;
    const puv = g.attributes.puv;
    const baseUV = bp.geos.glass.attributes.uv;
    const A = atlas();
    const cr = A.rect('crack');
    const none = A.sw('glassNone');
    const verts = bp.panes[i].verts;
    for (let k = 0; k < verts.length; k++) {
      const v = verts[k];
      if (st === 0) uv.setXY(v, baseUV.getX(v), baseUV.getY(v));
      else if (st === 1) uv.setXY(v, cr[0] + puv.getX(v) * (cr[2] - cr[0]), cr[1] + puv.getY(v) * (cr[3] - cr[1]));
      else uv.setXY(v, none[0], none[1]);
    }
    uv.needsUpdate = true;
  }
  function paneMatches(p, which) {
    if (which === undefined || which === null || which === 'all') return true;
    if (typeof which === 'number') return false;
    return p.name === which || p.zone === which || p.name.indexOf(which) === 0;
  }

  // ---- deformation ----
  function ensureDeformed() {
    if (deformed) return deformed;
    deformed = {};
    const list = [['paint', paintMesh], ['detail', detailMesh], ['glass', glassMesh], ['light', lightMesh]];
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i][1];
      if (!mesh) continue;
      const base = bp.geos[list[i][0]];
      let g = mesh === glassMesh && glassUV ? glassUV : null; // keeps the pane uv edits
      if (!g) {
        g = new THREE.BufferGeometry();
        for (const k in base.attributes) g.setAttribute(k, base.attributes[k]);
        g.setIndex(base.index);
        g.boundingBox = bp.box;
        g.boundingSphere = bp.sphere;
        mesh.geometry = g;
        owned.geos.push(g);
      }
      g.setAttribute('position', base.attributes.position.clone());
      g.setAttribute('normal', base.attributes.normal.clone());
      deformed[list[i][0]] = { g, base };
    }
    return deformed;
  }
  const _p = new THREE.Vector3();
  const _p1 = new THREE.Vector3();
  const _p2 = new THREE.Vector3();
  const _d0 = new THREE.Vector3();
  const _d1 = new THREE.Vector3();
  const _d2 = new THREE.Vector3();
  const _t1 = new THREE.Vector3();
  const _t2 = new THREE.Vector3();
  const _nn = new THREE.Vector3();
  function deform() {
    if (lod !== 0) return;
    D.f = damage.front;
    D.r = damage.rear;
    D.l = damage.left;
    D.rt = damage.right;
    D.roof = damage.roof;
    const total = D.f + D.r + D.l + D.rt + D.roof;
    const dd = ensureDeformed();
    for (const k in dd) {
      const { g, base } = dd[k];
      const bp0 = base.attributes.position;
      const bn0 = base.attributes.normal;
      const pa = g.attributes.position;
      const na = g.attributes.normal;
      const si = base.attributes.skinIndex;
      const n = bp0.count;
      for (let i = 0; i < n; i++) {
        const bone = si ? si.getX(i) : 0;
        _p.set(bp0.getX(i), bp0.getY(i), bp0.getZ(i));
        if (total === 0 || bp.rigid[bone]) {
          pa.setXYZ(i, _p.x, _p.y, _p.z);
          na.setXYZ(i, bn0.getX(i), bn0.getY(i), bn0.getZ(i));
          continue;
        }
        displace(_p, D, _d0);
        pa.setXYZ(i, _d0.x, _d0.y, _d0.z);
        // normal from the deformation of two tangent offsets
        _nn.set(bn0.getX(i), bn0.getY(i), bn0.getZ(i));
        if (Math.abs(_nn.y) < 0.9) _t1.set(0, 1, 0);
        else _t1.set(1, 0, 0);
        _t1.cross(_nn).normalize();
        _t2.crossVectors(_nn, _t1);
        displace(_p1.copy(_p).addScaledVector(_t1, 0.04), D, _d1);
        displace(_p2.copy(_p).addScaledVector(_t2, 0.04), D, _d2);
        _d1.sub(_d0);
        _d2.sub(_d0);
        _t1.crossVectors(_d1, _d2);
        const l = _t1.length();
        if (l > 1e-9) {
          _t1.multiplyScalar(1 / l);
          if (_t1.dot(_nn) < 0) _t1.negate();
          na.setXYZ(i, _t1.x, _t1.y, _t1.z);
        } else na.setXYZ(i, _nn.x, _nn.y, _nn.z);
      }
      pa.needsUpdate = true;
      na.needsUpdate = true;
    }
    for (const k in applied) applied[k] = damage[k];
  }

  // ---- parts that break off: bumpers, the bonnet, one front door per side -----------------------
  // The skinned copy collapses into its pivot (bone scale ≈ 0); `takeLoose()` hands out a
  // standalone twin of the part that the vehicle passes on as `vehicle:detach` (G.destruction
  // turns it into a tumbling debris body). One drop per part until it is repaired.
  const dropped = {}; // bone name → true while the part is off the car
  const pendingLoose = []; // {bone, zone} waiting for takeLoose()
  let dropList = null;
  function dropParts() {
    if (dropList) return dropList;
    dropList = [];
    if (boneByName('bumperFront')) dropList.push({ bone: 'bumperFront', zone: 'front', at: 0.85 });
    if (boneByName('bumperRear')) dropList.push({ bone: 'bumperRear', zone: 'rear', at: 0.85 });
    if (joints.bonnet && joints.bonnet.kind === 'lift') dropList.push({ bone: joints.bonnet.pivot.name, zone: 'front', at: 0.96 });
    for (const side of ['left', 'right']) {
      for (let i = 0; i < doors.length; i++) {
        const d = doors[i];
        if (d.side !== side || (d.kind !== 'hinge' && d.kind !== 'scissor')) continue;
        dropList.push({ bone: d.pivot.name, zone: side, at: 0.96 });
        break;
      }
    }
    return dropList;
  }
  function restoreDropped() {
    for (const n in dropped) {
      if (!dropped[n]) continue;
      dropped[n] = false;
      const b = boneByName(n);
      if (b) b.scale.setScalar(1);
    }
    pendingLoose.length = 0;
  }

  /** standalone mesh of everything skinned to `name` (and bones below it), at its current pose */
  function buildLoose(name, zone) {
    const bone = boneByName(name);
    if (!bone || lod !== 0) return null;
    const bi = bones.indexOf(bone);
    const inSet = new Uint8Array(bones.length);
    for (let i = 0; i < bones.length; i++) {
      let q = i;
      while (q >= 0 && q !== bi) q = bp.bones[q].parent;
      if (q === bi) inSet[i] = 1;
    }
    const inv = bp.inverses[bi];
    const P = [];
    const N = [];
    const UV = [];
    const C = [];
    const I = [];
    const groups = [];
    const burnt = model.burnt;
    const srcs = [paintMesh, detailMesh];
    for (let si = 0; si < 2; si++) {
      const mesh = srcs[si];
      const g = mesh && mesh.geometry;
      if (!g || !g.index || !g.attributes.skinIndex) continue;
      const pa = g.attributes.position;
      const na = g.attributes.normal;
      const ua = g.attributes.uv;
      const sa = g.attributes.skinIndex;
      const ta = g.attributes.tone;
      const idx = g.index.array;
      const remap = new Map();
      const start = I.length;
      for (let t = 0; t < idx.length; t += 3) {
        if (!inSet[sa.getX(idx[t])]) continue;
        for (let k = 0; k < 3; k++) {
          const vi = idx[t + k];
          let ni = remap.get(vi);
          if (ni === undefined) {
            ni = P.length / 3;
            remap.set(vi, ni);
            _v.fromBufferAttribute(pa, vi).applyMatrix4(inv);
            P.push(_v.x, _v.y, _v.z);
            _v.fromBufferAttribute(na, vi).transformDirection(inv);
            N.push(_v.x, _v.y, _v.z);
            UV.push(ua.getX(vi), ua.getY(vi));
            // paint tones baked to vertex colours (see the paint shader)
            const tone = ta ? ta.getX(vi) : 9;
            if (burnt) C.push(0.022, 0.019, 0.017);
            else if (tone < 0.5) C.push(paintMat.color.r * 0.82, paintMat.color.g * 0.82, paintMat.color.b * 0.82);
            else if (tone < 1.5) C.push(U.uC2.value.r, U.uC2.value.g, U.uC2.value.b);
            else if (tone < 2.5) C.push(U.uC3.value.r, U.uC3.value.g, U.uC3.value.b);
            else if (tone < 3.5) C.push(0.006, 0.006, 0.006);
            else if (tone < 4.5) C.push(0.018, 0.018, 0.018);
            else if (tone < 5.5) C.push(0.62, 0.62, 0.64);
            else if (tone < 6.5) C.push(0.005, 0.005, 0.005);
            else C.push(1, 1, 1);
          }
          I.push(ni);
        }
      }
      if (I.length > start) groups.push([start, I.length - start, si]);
    }
    if (!I.length) return null;
    // centre the geometry on the part so the debris body tumbles about its middle
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < P.length; i += 3) {
      if (P[i] < x0) x0 = P[i];
      if (P[i] > x1) x1 = P[i];
      if (P[i + 1] < y0) y0 = P[i + 1];
      if (P[i + 1] > y1) y1 = P[i + 1];
      if (P[i + 2] < z0) z0 = P[i + 2];
      if (P[i + 2] > z1) z1 = P[i + 2];
    }
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const cz = (z0 + z1) / 2;
    for (let i = 0; i < P.length; i += 3) {
      P[i] -= cx;
      P[i + 1] -= cy;
      P[i + 2] -= cz;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(UV), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    g.setIndex(P.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(I), 1) : new THREE.BufferAttribute(new Uint16Array(I), 1));
    for (let i = 0; i < groups.length; i++) g.addGroup(groups[i][0], groups[i][1], groups[i][2]);
    g.name = 'vmodel:loose';
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, [looseMaterial(), detailMaterial(burnt)]);
    mesh.name = 'loose:' + name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // world pose of the part as it sat on the car (the bone itself is collapsed by now)
    const sc = bone.scale.x;
    bone.scale.setScalar(1);
    bone.updateWorldMatrix(true, false);
    _m.copy(bone.matrixWorld);
    bone.scale.setScalar(sc);
    bone.updateWorldMatrix(false, true);
    _m.decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.position.set(cx, cy, cz).applyMatrix4(_m);
    mesh.userData.loose = { name, zone };
    return mesh;
  }

  function updateDetachables() {
    const list = dropParts();
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      const amt = damage[d.zone];
      const b = boneByName(d.bone);
      if (!b) continue;
      if (dropped[d.bone]) {
        if (amt >= d.at * 0.5) continue;
        // panel beaten back into shape: the part is on the car again
        dropped[d.bone] = false;
        b.scale.setScalar(1);
        for (let k = pendingLoose.length - 1; k >= 0; k--) if (pendingLoose[k].bone === d.bone) pendingLoose.splice(k, 1);
      } else if (amt > d.at) {
        dropped[d.bone] = true;
        pendingLoose.push({ bone: d.bone, zone: d.zone });
        b.scale.setScalar(0.0001);
      }
    }
    const bf = boneByName('bumperFront');
    const br = boneByName('bumperRear');
    const hang = (b, amt, sgnZ) => {
      if (!b || dropped[b.name]) return;
      const k = smooth(0.5, 0.85, amt);
      b.rotation.set(k * 0.35 * sgnZ, 0, k * 0.22 * (D.seed % 2 ? 1 : -1));
      b.position.y = b.userData.baseY - k * 0.08;
    };
    for (const b of [bf, br]) if (b && b.userData.baseY === undefined) b.userData.baseY = b.position.y;
    hang(bf, damage.front, 1);
    hang(br, damage.rear, -1);
    const hood = joints.bonnet;
    if (hood && hood._open < 0.5) hood.open = damage.front > 0.45 ? 0.06 + (damage.front - 0.45) * 0.25 : 0;
    const trunk = joints.boot;
    if (trunk && trunk._open < 0.5) trunk.open = damage.rear > 0.5 ? 0.05 + (damage.rear - 0.5) * 0.2 : 0;
  }

  function updateGlassFromDamage() {
    for (let i = 0; i < bp.panes.length; i++) {
      const z = bp.panes[i].zone;
      let a = z === 'front' ? Math.max(damage.front, damage.roof * 0.8) : z === 'rear' ? damage.rear : z === 'left' ? damage.left : z === 'right' ? damage.right : z === 'roof' ? damage.roof : 0;
      a = Math.max(a, (damage.front + damage.rear + damage.left + damage.right + damage.roof) * 0.16);
      const want = a > 0.8 ? 2 : a > 0.4 ? 1 : 0;
      if (want > paneState[i]) setPane(i, want);
    }
  }

  const _sirenOn = { a: 0, b: 0 };
  function sirenPhase(s) {
    if (s === true) {
      _sirenOn.a = 1;
      _sirenOn.b = 1;
      return;
    }
    if (typeof s !== 'number' || !(s > 0)) {
      _sirenOn.a = 0;
      _sirenOn.b = 0;
      return;
    }
    const f = s - Math.floor(s);
    const g = (f * 2 - Math.floor(f * 2)) * 3;
    const flash = g - Math.floor(g) < 0.55 ? 1 : 0.08;
    _sirenOn.a = f < 0.5 ? flash : 0.04;
    _sirenOn.b = f >= 0.5 ? flash : 0.04;
  }
  function blink(v) {
    if (v === true) return 1;
    if (typeof v === 'number') return v - Math.floor(v) < 0.5 && v > 0 ? 1 : 0;
    return 0;
  }

  const model = {
    group,
    def,
    lod,
    wheels,
    doors,
    joints,
    parts,
    seats: bp.seats.map((s) => ({ pos: new THREE.Vector3(s.x, s.y, s.z), role: s.role })),
    exhausts: bp.exhausts.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    headlightPos: bp.headlightPos.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    taillightPos: bp.taillightPos.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    sirenPos: bp.sirenPos.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    enginePos: new THREE.Vector3(bp.enginePos[0], bp.enginePos[1], bp.enginePos[2]),
    colliders: bp.colliders,
    /** current lamp state (read-only; change it with setLights) */
    lights,
    /** per-instance lamp channel intensities (index = LID); for builders' light hooks / animators */
    lampUniforms: uL,
    /** accumulated damage per zone 0..1 (read-only; change it with setDamage) */
    damage,
    /** glass pane state: 0 intact, 1 cracked, 2 gone (read-only) */
    panes: paneState,
    paneNames: bp.panes.map((p) => p.name),
    color,
    color2: U.uC2.value.getHex(),
    dirt: 0,
    burnt: false,
    seed,
    /** {tris, drawCalls} of this model (draw calls at night with lamps on: +1 glow) */
    info: { tris: bp.tris, drawCalls: bp.drawCalls },

    /**
     * setLights({head, tail, brake, reverse, indL, indR, siren, interior, high}) — merges into the
     * current state. siren / indL / indR: true (steady) or a phase number (blinking pattern).
     */
    setLights(state) {
      if (!state || disposed) return;
      for (const k in state) if (k in lights) lights[k] = state[k];
      const anyLamp = lights.head || lights.tail;
      uL[LID.HEAD] = lights.head ? 1 : 0;
      uL[LID.HIGH] = lights.head && lights.high ? 1 : 0;
      uL[LID.TAIL] = lights.brake ? 1 : lights.tail ? 0.32 : 0;
      uL[LID.REVERSE] = lights.reverse ? 1 : 0;
      uL[LID.IND_L] = blink(lights.indL);
      uL[LID.IND_R] = blink(lights.indR);
      sirenPhase(lights.siren);
      uL[LID.SIREN_A] = _sirenOn.a;
      uL[LID.SIREN_B] = _sirenOn.b;
      const s = lights.siren;
      uL[LID.BEACON] = s ? (typeof s === 'number' ? 0.25 + 0.75 * Math.abs(Math.sin(s * Math.PI * 2)) : 1) : 0;
      uL[LID.INTERIOR] = lights.interior ? 1 : 0;
      uL[LID.SIGN] = anyLamp ? 1 : 0.06;
      uL[LID.DRL] = anyLamp || lights.brake || lights.reverse ? 1 : 0;
      uL[LID.DASH] = anyLamp ? 0.35 : 0;
      uL[LID.PLATE] = lights.tail ? 0.12 : 0;
      uL[LID.AUX] = 0;
      const extraGlow = bp.lightHook ? bp.lightHook(lights, uL, model) : false;
      if (glowMesh) {
        let on = !!extraGlow;
        for (let i = 1; i < 15; i++) {
          if (uL[i] > 0.05 && i !== LID.SIGN && i !== LID.DASH) {
            on = true;
            break;
          }
        }
        glowMesh.visible = on && !model.burnt;
      }
    },

    /**
     * setDamage(zone, amount) — zone 'front'|'rear'|'left'|'right'|'roof'|'all', amount 0..1
     * (absolute, not additive). Crumples / dents the body (LOD0), scratches and darkens the
     * paint, cracks then removes glass, hangs then drops bumpers, pops the bonnet. 'all' ≥ 0.95
     * turns the model into a burnt wreck; 'all' 0 repairs everything except popped tyres.
     */
    setDamage(zone, amount) {
      if (disposed) return;
      const a = typeof amount === 'number' && amount === amount ? clamp01(amount) : 0;
      if (zone === 'all') for (const k in damage) damage[k] = a;
      else if (zone in damage) damage[zone] = a;
      else return;
      U.uDmg.value.set(damage.front, damage.rear, damage.left, damage.right);
      U.uMisc.value.x = damage.roof;
      const total = damage.front + damage.rear + damage.left + damage.right + damage.roof;
      const burnt = zone === 'all' ? a >= 0.95 : model.burnt && total > 4.5;
      if (burnt !== model.burnt) {
        model.burnt = burnt;
        U.uMisc.value.z = burnt ? 1 : 0;
        if (detailMesh) detailMesh.material = detailMaterial(burnt);
        for (let i = 0; i < wheels.length; i++) {
          const w = wheels[i];
          if (w.tyre) {
            const k = burnt || w.popped ? (w.rimRadius / w.radius) * 1.04 : 1;
            w.tyre.scale.set(1, k, k);
          }
        }
        if (glowMesh && burnt) glowMesh.visible = false;
      }
      if (total === 0) {
        for (let i = 0; i < paneState.length; i++) setPane(i, 0);
        if (deformed) {
          // drop the per-instance copies
          const list = [['paint', paintMesh], ['detail', detailMesh], ['glass', glassMesh], ['light', lightMesh]];
          for (let i = 0; i < list.length; i++) {
            const mesh = list[i][1];
            const d = deformed[list[i][0]];
            if (!mesh || !d) continue;
            mesh.geometry = d.base;
            owned.geos.splice(owned.geos.indexOf(d.g), 1);
            unshare(d.g, d.base);
            d.g.dispose();
            if (d.g === glassUV) glassUV = null;
          }
          deformed = null;
          for (const k in applied) applied[k] = 0;
        }
        if (glassUV) {
          setPaneAll0();
        }
        restoreDropped();
        for (const b of ['bumperFront', 'bumperRear']) {
          const bn = boneByName(b);
          if (bn) {
            bn.scale.setScalar(1);
            bn.rotation.set(0, 0, 0);
            if (bn.userData.baseY !== undefined) bn.position.y = bn.userData.baseY;
          }
        }
        if (joints.bonnet) joints.bonnet.open = 0;
        if (joints.boot) joints.boot.open = 0;
        return;
      }
      updateGlassFromDamage();
      if (lod === 0) {
        updateDetachables();
        let change = 0;
        for (const k in damage) change = Math.max(change, Math.abs(damage[k] - applied[k]));
        if (change >= 0.06 || (a >= 0.95 && change > 0)) deform();
      }
    },

    /**
     * takeLoose() → THREE.Mesh[] | null — parts that have just broken off through setDamage
     * (bumpers past 0.85 of their zone, the bonnet and one front door per side past 0.96), as
     * standalone world-space meshes (`userData.loose = {name, zone}`; shared materials, own
     * geometry — the taker disposes `mesh.geometry`). The skinned copy is already hidden. The
     * vehicle forwards them as `vehicle:detach {vehicle, part, impulse, dir}`; a model nobody
     * asks simply keeps the part hidden. LOD0 only.
     */
    takeLoose() {
      if (disposed || !pendingLoose.length) return null;
      const out = [];
      for (let i = 0; i < pendingLoose.length; i++) {
        const m = buildLoose(pendingLoose[i].bone, pendingLoose[i].zone);
        if (m) out.push(m);
      }
      pendingLoose.length = 0;
      return out.length ? out : null;
    },

    /** setColor(hex, hex2?, hex3?) — main paint (and optional livery tones) */
    setColor(hex, hex2, hex3) {
      if (disposed) return;
      if (typeof hex === 'number') {
        color = hex;
        model.color = hex;
        paintMat.color.setHex(hex);
        setFinish(hex);
      }
      if (typeof hex2 === 'number') {
        U.uC2.value.setHex(hex2);
        model.color2 = hex2;
      }
      if (typeof hex3 === 'number') U.uC3.value.setHex(hex3);
    },

    /** setDirt(0..1) — dust / mud on the lower body */
    setDirt(v) {
      if (disposed) return;
      const d = typeof v === 'number' && v === v ? clamp01(v) : 0;
      model.dirt = d;
      U.uMisc.value.y = d;
    },

    /**
     * breakGlass(which?, stage?) — which: 'all' (default) | pane index | pane name |
     * zone ('front'|'rear'|'left'|'right'|'roof'). Advances intact → cracked → gone, or sets
     * `stage` (0 intact, 1 cracked, 2 gone) explicitly.
     */
    breakGlass(which, stage) {
      if (disposed || !glassMesh) return;
      for (let i = 0; i < paneState.length; i++) {
        const hit = typeof which === 'number' ? which === i : paneMatches(bp.panes[i], which);
        if (!hit) continue;
        setPane(i, stage !== undefined ? stage : Math.min(2, paneState[i] + 1));
      }
    },

    /** popTire(i) — flattens tyre i (the rim drops onto the rubber) */
    popTire(i) {
      const w = wheels[i];
      if (!w || w.popped) return;
      w.popped = true;
      if (w.tyre) {
        const k = (w.rimRadius / w.radius) * 1.06;
        w.tyre.scale.set(1, k, k);
      }
    },

    /** repairTires() — re-inflates every tyre (visual only; the physics controller keeps its own flags) */
    repairTires() {
      for (let i = 0; i < wheels.length; i++) {
        wheels[i].popped = false;
        if (wheels[i].tyre && !model.burnt) wheels[i].tyre.scale.set(1, 1, 1);
      }
    },

    /** setJoint(name, 0..1) — doors / bonnet / boot / ladder … (see model.joints) */
    setJoint(name, v) {
      const j = joints[name];
      if (j) j.open = v;
      return !!j;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (group.parent) group.parent.remove(group);
      for (let i = 0; i < owned.geos.length; i++) {
        const g = owned.geos[i];
        const base = g === glassUV ? bp.geos.glass : null;
        unshareAll(g, bp.geos);
        if (base) unshare(g, base);
        g.dispose();
      }
      owned.geos.length = 0;
      for (let i = 0; i < owned.mats.length; i++) owned.mats[i].dispose();
      owned.mats.length = 0;
      if (skeleton) skeleton.dispose();
    },
  };
  function setPaneAll0() {
    for (let i = 0; i < paneState.length; i++) setPane(i, 0);
  }
  return model;
}

/** remove from `g` every attribute / index it shares with `base` (so g.dispose() keeps them) */
function unshare(g, base) {
  if (!g || !base) return;
  for (const k in g.attributes) if (base.attributes[k] === g.attributes[k]) g.deleteAttribute(k);
  if (g.index && g.index === base.index) g.setIndex(null);
}
function unshareAll(g, geos) {
  for (const k in geos) if (geos[k]) unshare(g, geos[k]);
}

/** curve(points [[z, y, round]...]) → fn(z) — polyline with rounded corners (round = blend distance) */
export function curve(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0]);
  const samples = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const rd = p[2] || 0;
    if (i === 0 || i === n - 1 || rd <= 0) {
      samples.push([p[0], p[1]]);
      continue;
    }
    const a = pts[i - 1];
    const b = pts[i + 1];
    const la = Math.hypot(p[0] - a[0], p[1] - a[1]);
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ta = Math.min(0.49, rd / Math.max(1e-6, la));
    const tb = Math.min(0.49, rd / Math.max(1e-6, lb));
    const s0 = [p[0] + (a[0] - p[0]) * ta, p[1] + (a[1] - p[1]) * ta];
    const s1 = [p[0] + (b[0] - p[0]) * tb, p[1] + (b[1] - p[1]) * tb];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      samples.push([u * u * s0[0] + 2 * u * t * p[0] + t * t * s1[0], u * u * s0[1] + 2 * u * t * p[1] + t * t * s1[1]]);
    }
  }
  // make z monotone
  for (let i = 1; i < samples.length; i++) if (samples[i][0] < samples[i - 1][0]) samples[i][0] = samples[i - 1][0];
  return (z) => {
    if (z <= samples[0][0]) return samples[0][1];
    const last = samples[samples.length - 1];
    if (z >= last[0]) return last[1];
    let lo = 0;
    let hi = samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid][0] <= z) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[hi];
    const t = b[0] - a[0] > 1e-9 ? (z - a[0]) / (b[0] - a[0]) : 0;
    return a[1] + (b[1] - a[1]) * t;
  };
}

export { smooth, clamp01, prng };

// =================================================================================================
// 8. Legacy blueprint API (kept for models_special.js until the vspecial-model rewrite)
// =================================================================================================

const TRIM_COLOR = 0x1b1c20;
const GLASS_OPTS = { color: 0x7f93a6, opacity: 0.55 };

/**
 * merge(list) → one non-indexed BufferGeometry (position / normal / uv) or null for an empty
 * list. Input geometries are disposed.
 * @param {THREE.BufferGeometry[]} list
 * @returns {THREE.BufferGeometry|null}
 */
export function merge(list) {
  const parts = [];
  for (let i = 0; i < list.length; i++) {
    let g = list[i];
    if (!g) continue;
    if (g.index) {
      const n = g.toNonIndexed();
      g.dispose();
      g = n;
    }
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count | 0) * 2), 2));
    parts.push(g);
  }
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  const out = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) parts[i].dispose();
  return out;
}

/** box(w, h, d, x, y, z, yaw?) → BoxGeometry centred at (x, y, z). */
export function box(w, h, d, x = 0, y = 0, z = 0, yaw = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (yaw) g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

/** cyl(r0, r1, len, axis, x, y, z, seg) → cylinder along 'x' | 'y' | 'z' centred at (x, y, z). */
export function cyl(r0, r1, len, axis, x = 0, y = 0, z = 0, seg = 12) {
  const g = new THREE.CylinderGeometry(r0, r1, len, seg);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** ellipsoid(rx, ry, rz, x, y, z) → scaled sphere. */
export function ellipsoid(rx, ry, rz, x = 0, y = 0, z = 0, ws = 14, hs = 10) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.scale(rx, ry, rz);
  g.translate(x, y, z);
  return g;
}

/** sideProfile(points [[z, y]...], width, bevel) → side silhouette extruded across x. */
export function sideProfile(points, width, bevel = 0.05) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const b = Math.min(bevel, width * 0.2);
  const depth = Math.max(0.01, width - b * 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 4 });
  g.rotateY(-Math.PI / 2);
  g.translate(depth / 2, 0, 0);
  return g;
}

/** topProfile(points [[x, z]...], y0, height, bevel) → top outline extruded upwards. */
export function topProfile(points, y0, height, bevel = 0.05) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], -points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], -points[i][1]);
  shape.closePath();
  const b = Math.min(bevel, height * 0.3);
  const depth = Math.max(0.01, height - b * 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0 + b, 0);
  return g;
}

let legacyWheelGeo = null;
function legacyUnitWheel() {
  if (legacyWheelGeo) return legacyWheelGeo;
  const paint = (g, r, gr, b) => {
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c[i * 3] = r;
      c[i * 3 + 1] = gr;
      c[i * 3 + 2] = b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  const tyre = paint(new THREE.CylinderGeometry(1, 1, 1, 18).rotateZ(Math.PI / 2).toNonIndexed(), 0.035, 0.035, 0.04);
  const hub = paint(new THREE.CylinderGeometry(0.6, 0.6, 1.04, 10).rotateZ(Math.PI / 2).toNonIndexed(), 0.55, 0.57, 0.6);
  const sp = paint(new THREE.BoxGeometry(1.06, 0.2, 1.0).toNonIndexed(), 0.2, 0.2, 0.22);
  legacyWheelGeo = mergeGeometries([tyre, hub, sp], false);
  return legacyWheelGeo;
}

const M = {
  paint: (color) => G.materials.get('car_paint', { color }),
  flat: (color) => G.materials.solid(color, { roughness: 0.55, metalness: 0.1 }),
  trim: () => G.materials.solid(TRIM_COLOR, { roughness: 0.6, metalness: 0.2 }),
  metal: () => G.materials.solid(0x8d939c, { roughness: 0.35, metalness: 0.85 }),
  glass: () => G.materials.get('glass', GLASS_OPTS),
  wheel: () => G.materials.solid(0xffffff, { vertexColors: true, roughness: 0.75 }),
  dark: () => G.materials.solid(0x14151a, { roughness: 0.7 }),
};

const LEGACY_LIGHTS = {
  head: [() => G.materials.solid(0xcdd5de, { roughness: 0.25, metalness: 0.3 }), () => G.materials.glow(0xfff1cf, 5)],
  tail: [() => G.materials.solid(0x5c0d0d, { roughness: 0.35 }), () => G.materials.glow(0xff2a1a, 1.5), () => G.materials.glow(0xff2a1a, 5)],
  reverse: [() => G.materials.solid(0xb9bec6, { roughness: 0.3 }), () => G.materials.glow(0xffffff, 3.5)],
  indL: [() => G.materials.solid(0x8a5a12, { roughness: 0.4 }), () => G.materials.glow(0xffa51f, 4)],
  indR: [() => G.materials.solid(0x8a5a12, { roughness: 0.4 }), () => G.materials.glow(0xffa51f, 4)],
  sirenA: [() => G.materials.solid(0x5a1212, { roughness: 0.3 }), () => G.materials.glow(0xff2222, 7)],
  sirenB: [() => G.materials.solid(0x101f5a, { roughness: 0.3 }), () => G.materials.glow(0x2a5cff, 7)],
  sign: [() => G.materials.solid(0x8a7a3a, { roughness: 0.4 }), () => G.materials.glow(0xffe27a, 2.5)],
  glow: [() => G.materials.glow(0x36e0ff, 3), () => G.materials.glow(0x36e0ff, 6)],
};

/**
 * newBlueprint(def) → empty LEGACY blueprint (simple multi-mesh models; see models_special.js).
 * Builders fill paint[], second[] (+ secondColor), trim[], metal[], glass[], lights{…}, wheels[],
 * parts[{name, parent?, pos, mat, geo[]}], doors[{x, y, z, side}], seats, exhausts,
 * headlightPos, enginePos, colliders[{shape, half, offset}].
 */
export function newBlueprint(def) {
  return {
    def,
    paint: [],
    second: [],
    secondColor: 0xe8e8e8,
    trim: [],
    metal: [],
    glass: [],
    lights: { head: [], tail: [], reverse: [], indL: [], indR: [], sirenA: [], sirenB: [], sign: [], glow: [] },
    wheels: [],
    parts: [],
    doors: [],
    seats: def.seats,
    exhausts: [],
    headlightPos: [],
    enginePos: [0, def.dims.height * 0.4, def.dims.length * 0.3],
    colliders: [],
    geo: null,
  };
}

function legacyBake(bp) {
  if (bp.geo) return bp.geo;
  const geo = { paint: merge(bp.paint), second: merge(bp.second), trim: merge(bp.trim), metal: merge(bp.metal), glass: merge(bp.glass), lights: {}, parts: [], lod1: null };
  for (const k in bp.lights) geo.lights[k] = merge(bp.lights[k]);
  for (let i = 0; i < bp.parts.length; i++) geo.parts.push(merge(bp.parts[i].geo));
  bp.paint = bp.second = bp.trim = bp.metal = bp.glass = null;
  bp.geo = geo;
  return geo;
}

function legacyLod1(bp) {
  const geo = bp.geo;
  if (geo.lod1) return geo.lod1;
  const list = [];
  const push = (g) => {
    if (g) list.push(g.clone());
  };
  push(geo.trim);
  push(geo.metal);
  push(geo.glass);
  for (let i = 0; i < bp.wheels.length; i++) {
    const w = bp.wheels[i];
    list.push(cyl(w.radius, w.radius, w.width, 'x', w.x, w.y, w.z, 10));
  }
  geo.lod1 = merge(list);
  return geo.lod1;
}

/**
 * instantiate(bp, {color, seed, lod}) → vehicle model from a LEGACY blueprint (ARCHITECTURE §10.1).
 * Prefer `Kit` + `instantiateKit` for new models.
 */
export function instantiate(bp, opts) {
  if (bp && bp.kit) return instantiateKit(bp, opts);
  const o = opts || {};
  const def = bp.def;
  const geo = legacyBake(bp);
  const lod = o.lod | 0;
  const seed = o.seed !== undefined ? o.seed >>> 0 : (Math.random() * 0xffffffff) >>> 0;
  let color = o.color !== undefined && o.color !== null ? o.color : def.colors[seed % def.colors.length];
  const group = new THREE.Group();
  group.name = 'vehicle:' + def.id;
  const add = (geometry, material, shadow) => {
    if (!geometry) return null;
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = shadow !== false;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const body = add(geo.paint, M.paint(color));
  const second = add(geo.second, M.flat(bp.secondColor));
  const glassMeshes = [];
  const lightMeshes = {};
  const parts = { body, glass: glassMeshes, second };
  const wheels = [];
  const paintMeshes = body ? [body] : [];
  if (lod === 0) {
    parts.trim = add(geo.trim, M.trim());
    parts.metal = add(geo.metal, M.metal());
    const glass = add(geo.glass, M.glass(), false);
    if (glass) {
      glass.renderOrder = 2;
      glassMeshes.push(glass);
    }
    for (const k in geo.lights) {
      if (!geo.lights[k]) continue;
      lightMeshes[k] = add(geo.lights[k], LEGACY_LIGHTS[k][0](), false);
    }
  } else {
    parts.trim = add(legacyLod1(bp), M.dark());
  }
  const wheelMat = M.wheel();
  const unit = legacyUnitWheel();
  for (let i = 0; i < bp.wheels.length; i++) {
    const w = bp.wheels[i];
    const pivot = new THREE.Object3D();
    pivot.position.set(w.x, w.y, w.z);
    group.add(pivot);
    let spin;
    if (lod === 0) {
      spin = new THREE.Mesh(unit, wheelMat);
      spin.scale.set(w.width, w.radius, w.radius);
      spin.castShadow = true;
    } else spin = new THREE.Object3D();
    pivot.add(spin);
    wheels.push({ pivot, spin, radius: w.radius, width: w.width, pos: { x: w.x, y: w.y, z: w.z }, front: !!w.front, left: w.x > 0, steer: w.steer !== undefined ? w.steer : !!w.front, popped: false });
  }
  const partNodes = {};
  for (let i = 0; i < bp.parts.length; i++) {
    const p = bp.parts[i];
    const node = new THREE.Group();
    node.name = p.name;
    node.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (geo.parts[i]) {
      const material = p.mat === 'trim' ? M.trim() : p.mat === 'metal' ? M.metal() : p.mat === 'glass' ? M.glass() : p.mat === 'second' ? M.flat(bp.secondColor) : M.paint(color);
      const m = new THREE.Mesh(geo.parts[i], material);
      m.castShadow = true;
      node.add(m);
      if (!p.mat || p.mat === 'paint') paintMeshes.push(m);
    }
    (p.parent && partNodes[p.parent] ? partNodes[p.parent] : group).add(node);
    partNodes[p.name] = node;
    parts[p.name] = node;
  }
  const doors = [];
  for (let i = 0; i < bp.doors.length; i++) {
    const d = bp.doors[i];
    const pivot = new THREE.Object3D();
    pivot.position.set(d.x, d.y, d.z);
    group.add(pivot);
    const door = { pivot, side: d.side, _open: 0 };
    Object.defineProperty(door, 'open', {
      get() {
        return door._open;
      },
      set(v) {
        door._open = v < 0 ? 0 : v > 1 ? 1 : v;
        pivot.rotation.y = door._open * 1.1 * (d.side === 'left' ? -1 : 1);
      },
    });
    doors.push(door);
  }
  const lights = { head: false, tail: false, brake: false, reverse: false, indL: false, indR: false, siren: false, interior: false };
  const damage = { front: 0, rear: 0, left: 0, right: 0, roof: 0 };
  let disposed = false;
  function setLight(key, level) {
    const mesh = lightMeshes[key];
    if (!mesh) return;
    const mats = LEGACY_LIGHTS[key];
    mesh.material = mats[Math.min(level, mats.length - 1)]();
  }
  const model = {
    group,
    def,
    wheels,
    doors,
    parts,
    joints: {},
    seats: bp.seats.map((s) => ({ pos: new THREE.Vector3(s.x, s.y, s.z), role: s.role })),
    exhausts: bp.exhausts.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    headlightPos: bp.headlightPos.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    enginePos: new THREE.Vector3(bp.enginePos[0], bp.enginePos[1], bp.enginePos[2]),
    colliders: bp.colliders,
    lights,
    damage,
    lod,
    setLights(state) {
      if (!state) return;
      for (const k in state) if (k in lights) lights[k] = state[k];
      setLight('head', lights.head ? 1 : 0);
      setLight('tail', lights.brake ? 2 : lights.tail ? 1 : 0);
      setLight('reverse', lights.reverse ? 1 : 0);
      setLight('indL', lights.indL ? 1 : 0);
      setLight('indR', lights.indR ? 1 : 0);
      const s = lights.siren;
      const phase = typeof s === 'number' ? s - Math.floor(s) : 0;
      setLight('sirenA', s === true || (typeof s === 'number' && s > 0 && phase < 0.5) ? 1 : 0);
      setLight('sirenB', s === true || (typeof s === 'number' && s > 0 && phase >= 0.5) ? 1 : 0);
      setLight('sign', lights.tail || lights.head ? 1 : 0);
      setLight('glow', lights.head ? 1 : 0);
    },
    setDamage(zone, amount) {
      const a = amount < 0 ? 0 : amount > 1 ? 1 : amount;
      if (zone === 'all') for (const k in damage) damage[k] = a;
      else if (zone in damage) damage[zone] = a;
      let total = 0;
      for (const k in damage) total += damage[k];
      if (total === 0) for (let i = 0; i < glassMeshes.length; i++) glassMeshes[i].visible = true;
      const wreck = total / 5 > 0.85;
      if (wreck !== model.burnt) {
        model.burnt = wreck;
        const material = wreck ? G.materials.solid(0x1a1714, { roughness: 0.95 }) : M.paint(color);
        for (let i = 0; i < paintMeshes.length; i++) paintMeshes[i].material = material;
      }
    },
    burnt: false,
    setColor(hex) {
      color = hex;
      model.color = hex;
      if (model.burnt) return;
      const material = M.paint(color);
      for (let i = 0; i < paintMeshes.length; i++) paintMeshes[i].material = material;
    },
    color,
    setDirt(v) {
      model.dirt = v < 0 ? 0 : v > 1 ? 1 : v;
    },
    dirt: 0,
    breakGlass(which) {
      for (let i = 0; i < glassMeshes.length; i++) if (which === 'all' || which === undefined || which === i) glassMeshes[i].visible = false;
    },
    popTire(i) {
      const w = wheels[i];
      if (!w || w.popped) return;
      w.popped = true;
      w.spin.scale.y *= 0.82;
      w.spin.scale.z *= 0.82;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (group.parent) group.parent.remove(group);
    },
  };
  return model;
}

/** addWheel(bp, x, z, radius, width, front, steer?) — legacy blueprint wheel at height `radius`. */
export function addWheel(bp, x, z, radius, width, front, steer) {
  bp.wheels.push({ x, y: radius, z, radius, width, front: !!front, steer });
}

/** boxCollider(bp, hx, hy, hz, x, y, z) — legacy blueprint box collider. */
export function boxCollider(bp, hx, hy, hz, x, y, z) {
  bp.colliders.push({ shape: 'box', half: [hx, hy, hz], offset: [x, y, z] });
}

export { M as KIT_MATERIALS };
