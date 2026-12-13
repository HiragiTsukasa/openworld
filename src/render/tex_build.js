// MUGEN CITY — building texture generators (tex module): facade tiles with night-window data,
// roofs and building materials (brick, plaster, wood, metals, glass, corrugated, tiles, shoji,
// shipping containers).
//
// Facade tiles are painted in metres (one tile = meta.tileW × meta.tileH m = bays × floors) on
// three canvases at once: colour, height (relief → normal map) and material (roughness /
// metalness / wall mask). The emissive map is an RGBA DataTexture: RGB = interior light colour
// (curtains, blinds, ceiling falloff baked in), A = per-window switch-on rank (0..1, 255 = wall)
// used by materials.applyNightWindows to light windows progressively through the night.

import { RNG } from '../core/rng.js';
import {
  texSize, makeCanvas, css, mixHex, shade, fbm, worley, white, sstep, readRGB, flush, normalCanvas, ormCanvas,
  cavity, Slicer, surfaceOut, FONT_SANS, FONT_SERIF, fillTextFit, rrect, vgrad, hgrad, verticalText, lut, wrapDraw,
} from './tex_core.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const LIGHTS = {
  warm: [0xffc779, 0xffd393, 0xffdfa8, 0xffcf86],
  neutral: [0xffe8c4, 0xfff0d6],
  cool: [0xe4eeff, 0xf2f6ff, 0xd8e6ff],
  tv: [0x9ab4ff],
};
const CURTAINS = [0xe9e2d2, 0xd8cfbd, 0xf1efe8, 0xc9b79a, 0xb7c4c9, 0xd9c2b0, 0x9fa9a0, 0xe5d6a8, 0xc7a7a0, 0xa7b4c8];
const LAUNDRY = [0xf4f4f0, 0x4a6fa5, 0xd9534f, 0xf0c419, 0x5cb85c, 0xe8e2d4, 0x7b5ea7, 0x2f3542, 0xf19cbb, 0x6ec6ca];

// ------------------------------------------------------------------------------------------------
// Facade painter (metric coordinates, y from the top of the tile)
// ------------------------------------------------------------------------------------------------

class FP {
  constructor(S, tileW, tileH, seed) {
    this.S = S;
    this.W = tileW;
    this.H = tileH;
    this.sx = S / tileW;
    this.sy = S / tileH;
    this.rng = new RNG(seed);
    this.seed = seed;
    this.c = makeCanvas(S);
    this.h = makeCanvas(S);
    this.m = makeCanvas(S);
    this.cx = this.c.getContext('2d');
    this.hx = this.h.getContext('2d');
    this.mx = this.m.getContext('2d');
    this.hx.fillStyle = 'rgb(128,128,128)';
    this.hx.fillRect(0, 0, S, S);
    this.mx.fillStyle = 'rgb(220,0,255)';
    this.mx.fillRect(0, 0, S, S);
    /** windows (metres): {x, y, w, h, light, curtain, blinds, rank, lit, kind} */
    this.wins = [];
  }
  px(x) {
    return x * this.sx;
  }
  /** rasterise pending canvas ops and yield (keeps generator slices short) */
  *breath() {
    flush(this.cx);
    flush(this.hx);
    flush(this.mx);
    yield;
  }
  py(y) {
    return y * this.sy;
  }
  /** fill a metric rect on the canvases: col (hex|style|null), ht (0..255|null), rough/metal (0..1|null), wall (bool) */
  rect(x, y, w, h, col, ht, rough, metal, wall) {
    const X = x * this.sx;
    const Y = y * this.sy;
    const Wd = w * this.sx;
    const Hd = h * this.sy;
    if (col !== null && col !== undefined) {
      this.cx.fillStyle = typeof col === 'number' ? css(col) : col;
      this.cx.fillRect(X, Y, Wd, Hd);
    }
    if (ht !== null && ht !== undefined) {
      this.hx.fillStyle = 'rgb(' + ht + ',' + ht + ',' + ht + ')';
      this.hx.fillRect(X, Y, Wd, Hd);
    }
    if (rough !== null && rough !== undefined) {
      this.mx.fillStyle = 'rgb(' + Math.round(rough * 255) + ',' + Math.round((metal || 0) * 255) + ',' + (wall ? 255 : 0) + ')';
      this.mx.fillRect(X, Y, Wd, Hd);
    }
  }
  /** vertical gradient fill on the colour canvas only */
  grad(x, y, w, h, stops) {
    this.cx.fillStyle = vgrad(this.cx, y * this.sy, (y + h) * this.sy, stops);
    this.cx.fillRect(x * this.sx, y * this.sy, w * this.sx, h * this.sy);
  }
  /** colour alpha overlay */
  shadeRect(x, y, w, h, style) {
    this.cx.fillStyle = style;
    this.cx.fillRect(x * this.sx, y * this.sy, w * this.sx, h * this.sy);
  }
}

/** glass pane with interior: dark depth, sky reflection, curtains / blinds; registers the window */
function pane(p, x, y, w, h, o) {
  const rng = p.rng;
  const tint = o.tint === undefined ? 0x223040 : o.tint;
  // interior depth gradient + sky reflection
  p.grad(x, y, w, h, [[0, shade(tint, 1.9)], [0.45, shade(tint, 1.05)], [1, shade(tint, 0.75)]]);
  const refl = o.refl === undefined ? 0.22 : o.refl;
  if (refl > 0) {
    // sky reflection: brighter towards the top + one soft broad diagonal sheen
    const cx = p.cx;
    cx.save();
    cx.beginPath();
    cx.rect(p.px(x), p.py(y), p.px(w), p.py(h));
    cx.clip();
    const k = 0.7 + rng.next() * 0.6;
    cx.globalAlpha = Math.min(1, refl * k);
    cx.fillStyle = vgrad(cx, p.py(y), p.py(y + h), [[0, 'rgba(196,214,232,0.9)'], [0.55, 'rgba(120,140,160,0.35)'], [1, 'rgba(60,70,80,0)']]);
    cx.fillRect(p.px(x), p.py(y), p.px(w), p.py(h));
    const x0 = p.px(x + w * (rng.next() * 1.2 - 0.1));
    const g = cx.createLinearGradient(x0 - p.px(w * 0.4), 0, x0 + p.px(w * 0.4), 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(235,242,250,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = g;
    cx.setTransform(1, 0, -0.35, 1, p.py(y + h) * 0.35, 0);
    cx.fillRect(x0 - p.px(w * 0.4), p.py(y), p.px(w * 0.8), p.py(h));
    cx.restore();
  }
  const curtain = o.curtain === undefined ? (rng.chance(0.6) ? rng.range(0.15, 0.9) : 0) : o.curtain;
  const ccol = o.curtainColor || CURTAINS[rng.int(CURTAINS.length)];
  if (curtain > 0 && !o.blinds) {
    // two curtains drawn from the sides (folds as vertical light stripes)
    const cw = (w * curtain) / 2;
    for (const side of [0, 1]) {
      const cx0 = side ? x + w - cw : x;
      p.rect(cx0, y + h * 0.02, cw, h * 0.98, shade(ccol, 0.78), null);
      const folds = Math.max(2, Math.round(cw / 0.12));
      for (let f = 0; f < folds; f++) p.shadeRect(cx0 + (f / folds) * cw, y, (cw / folds) * 0.45, h, 'rgba(255,255,255,0.12)');
    }
  }
  let blinds = 0;
  if (o.blinds) {
    blinds = o.blinds === true ? rng.range(0.2, 1) : o.blinds;
    const bh = h * blinds;
    p.rect(x, y, w, bh, o.blindColor || 0xb9bcbe, null);
    const n = Math.max(3, Math.round(bh / 0.05));
    for (let k = 0; k < n; k++) p.shadeRect(x, y + (k / n) * bh, w, (bh / n) * 0.35, 'rgba(0,0,0,0.16)');
  }
  p.rect(x, y, w, h, null, o.depth === undefined ? 70 : o.depth, o.rough === undefined ? 0.06 : o.rough, o.metal === undefined ? 0.35 : o.metal, false);
  if (o.register !== false) {
    p.wins.push({
      x, y, w, h,
      light: o.light || null,
      curtain: curtain > 0 && !o.blinds ? curtain : 0,
      ccol,
      blinds,
      rank: rng.next(),
      bright: o.bright || 1,
      shopLight: !!o.shopLight,
      grid: o.grid || 0,
    });
  }
}

/** window frame + mullions (metres). cols/rows split, fw = frame width */
function frame(p, x, y, w, h, o) {
  const fw = o.fw || 0.05;
  const col = o.color === undefined ? 0x8b9096 : o.color;
  const ht = o.ht === undefined ? 150 : o.ht;
  const r = o.rough === undefined ? 0.35 : o.rough;
  const m = o.metal === undefined ? 0.8 : o.metal;
  p.rect(x, y, w, fw, col, ht, r, m);
  p.rect(x, y + h - fw, w, fw, shade(col, 0.85), ht, r, m);
  p.rect(x, y, fw, h, shade(col, 0.95), ht, r, m);
  p.rect(x + w - fw, y, fw, h, shade(col, 0.9), ht, r, m);
  const cols = o.cols || 1;
  for (let k = 1; k < cols; k++) p.rect(x + (k * w) / cols - fw * 0.4, y, fw * 0.8, h, shade(col, 0.92), ht, r, m);
  const rows = o.rows || 1;
  for (let k = 1; k < rows; k++) {
    const yy = o.transom ? y + h * o.transom : y + (k * h) / rows;
    p.rect(x, yy - fw * 0.4, w, fw * 0.8, col, ht, r, m);
  }
}

/** sill: light ledge under a window, casting a soft shadow */
function sill(p, x, y, w, col) {
  p.rect(x - 0.05, y, w + 0.1, 0.06, shade(col, 1.08), 190, 0.7, 0);
  p.shadeRect(x - 0.05, y + 0.06, w + 0.1, 0.05, 'rgba(0,0,0,0.18)');
}

/**
 * patternWall(p, cellW, cellH (m), cols, rows, stagger, drawCell, jointColor) — fills the whole
 * wall with a repeating pattern of cols × rows cells (fast for thousands of small tiles).
 */
function patternWall(p, cw, ch, cols, rows, stagger, drawCell, jc) {
  const pw = Math.max(cols * 2, Math.round(cw * cols * p.sx));
  const phh = Math.max(rows * 2, Math.round(ch * rows * p.sy));
  const c = makeCanvas(pw, phh);
  const h = makeCanvas(pw, phh);
  const pc = c.getContext('2d');
  const ph = h.getContext('2d');
  pc.fillStyle = css(jc);
  pc.fillRect(0, 0, pw, phh);
  ph.fillStyle = 'rgb(100,100,100)';
  ph.fillRect(0, 0, pw, phh);
  const w = pw / cols;
  const hh = phh / rows;
  for (let r = 0; r < rows; r++) {
    const off = stagger && r % 2 ? w / 2 : 0;
    for (let k = -1; k < cols; k++) drawCell(pc, ph, k * w + off, r * hh, w, hh);
  }
  p.cx.fillStyle = p.cx.createPattern(c, 'repeat');
  p.cx.fillRect(0, 0, p.S, p.S);
  p.hx.fillStyle = p.hx.createPattern(h, 'repeat');
  p.hx.fillRect(0, 0, p.S, p.S);
}

/** wall base with a texture type: 'paint' | 'tile' (small cladding tiles) | 'panel' (joints) | 'stone' | 'siding' | 'brick' | 'concrete' */
function wall(p, type, col, o) {
  const S = p.S;
  p.rect(0, 0, p.W, p.H, col, 128, o && o.rough !== undefined ? o.rough : 0.85, 0, true);
  const cx = p.cx;
  const hx = p.hx;
  const rng = p.rng;
  const jc = (o && o.joint) || shade(col, 0.82);
  if (type === 'tile') {
    // 45 × 95 mm "nidan" tiles, staggered rows — painted once into a pattern cell
    patternWall(p, 0.227, 0.06, 4, 8, true, (pc, ph, x, y, w, h) => {
      pc.fillStyle = css(shade(col, 0.94 + rng.next() * 0.1));
      pc.fillRect(x + 1, y + 1, w - 2, h - 2);
      ph.fillStyle = 'rgb(140,140,140)';
      ph.fillRect(x + 1, y + 1, w - 2, h - 2);
    }, jc);
  } else if (type === 'panel' || type === 'stone') {
    const pw = (o && o.pw) || (type === 'stone' ? 1.2 : p.W / Math.max(1, Math.round(p.W / 1.8)));
    const ph = (o && o.ph) || (type === 'stone' ? 0.6 : p.H / Math.max(1, Math.round(p.H / 0.9)));
    for (let y = 0; y < p.H - 0.01; y += ph) {
      for (let x = 0; x < p.W - 0.01; x += pw) {
        const k = type === 'stone' ? 0.92 + rng.next() * 0.14 : 0.97 + rng.next() * 0.05;
        p.rect(x + 0.008, y + 0.008, pw - 0.016, ph - 0.016, shade(col, k), 136, null);
      }
    }
    for (let y = 0; y <= p.H; y += ph) p.rect(0, y - 0.008, p.W, 0.016, jc, 100, null);
    for (let x = 0; x <= p.W; x += pw) p.rect(x - 0.008, 0, 0.016, p.H, jc, 100, null);
  } else if (type === 'siding') {
    // lap siding boards (horizontal), 0.2 m exposure, slight shadow under each board
    const bh = (o && o.board) || 0.2;
    for (let y = 0; y < p.H; y += bh) {
      cx.fillStyle = vgrad(cx, p.py(y), p.py(y + bh), [[0, css(shade(col, 1.04))], [0.85, css(col)], [1, css(shade(col, 0.72))]]);
      cx.fillRect(0, p.py(y), S, p.py(bh) + 1);
      hx.fillStyle = vgrad(hx, p.py(y), p.py(y + bh), [[0, 'rgb(118,118,118)'], [0.9, 'rgb(150,150,150)'], [1, 'rgb(105,105,105)']]);
      hx.fillRect(0, p.py(y), S, p.py(bh) + 1);
    }
    // vertical board joints
    for (let k = 0; k < 4; k++) p.rect(rng.next() * p.W, 0, 0.012, p.H, shade(col, 0.8), 110, null);
  } else if (type === 'brick') {
    patternWall(p, 0.23, 0.075, 4, 8, true, (pc, ph, x, y, w, h) => {
      pc.fillStyle = css(shade(col, 0.86 + rng.next() * 0.24));
      pc.fillRect(x + 1, y + 1, w - 2, h - 2);
      ph.fillStyle = 'rgb(' + (140 + rng.int(12)) + ',140,140)';
      ph.fillRect(x + 1, y + 1, w - 2, h - 2);
    }, jc);
  } else if (type === 'concrete') {
    // formwork panels + tie holes
    const pw = 0.9;
    const ph = 1.8;
    for (let y = 0; y <= p.H + 0.01; y += ph) p.rect(0, y - 0.006, p.W, 0.012, shade(col, 0.86), 112, null);
    for (let x = 0; x <= p.W + 0.01; x += pw) p.rect(x - 0.006, 0, 0.012, p.H, shade(col, 0.88), 112, null);
    for (let y = ph / 6; y < p.H; y += ph / 3) {
      for (let x = pw / 4; x < p.W; x += pw / 2) {
        cx.fillStyle = css(shade(col, 0.6));
        cx.beginPath();
        cx.arc(p.px(x), p.py(y), p.px(0.014), 0, 6.283);
        cx.fill();
      }
    }
  } else if (type === 'corrugated') {
    // one rib painted into a 1-px-tall pattern strip
    const pw = Math.max(3, Math.round(0.076 * p.sx));
    const strip = makeCanvas(pw, 1);
    const hs = makeCanvas(pw, 1);
    const sc = strip.getContext('2d');
    const sh = hs.getContext('2d');
    sc.fillStyle = hgrad(sc, 0, pw, [[0, css(shade(col, 0.82))], [0.5, css(shade(col, 1.08))], [1, css(shade(col, 0.82))]]);
    sc.fillRect(0, 0, pw, 1);
    sh.fillStyle = hgrad(sh, 0, pw, [[0, 'rgb(90,90,90)'], [0.5, 'rgb(170,170,170)'], [1, 'rgb(90,90,90)']]);
    sh.fillRect(0, 0, pw, 1);
    cx.fillStyle = cx.createPattern(strip, 'repeat');
    cx.fillRect(0, 0, S, S);
    hx.fillStyle = hx.createPattern(hs, 'repeat');
    hx.fillRect(0, 0, S, S);
  } else if (type === 'ribbed') {
    // horizontal steel siding ribs
    const pitch = 0.25;
    for (let y = 0; y < p.H; y += pitch) {
      p.rect(0, y, p.W, 0.03, shade(col, 1.12), 170, null);
      p.rect(0, y + 0.03, p.W, 0.02, shade(col, 0.8), 100, null);
    }
  } else if (type === 'plaster') {
    // nothing structured: noise added by weathering
  }
}

/** dirt streaks below sills + grime + colour noise on wall pixels, then return raw set */
function* finishFacade(p, o) {
  const S = p.S;
  const N = S * S;
  const rng = p.rng;
  // streak overlay: darker vertical gradients under windows / slabs
  const st = makeCanvas(S);
  const sx = st.getContext('2d');
  sx.fillStyle = '#000';
  sx.fillRect(0, 0, S, S);
  const dirt = o.dirt === undefined ? 0.5 : o.dirt;
  for (const w of p.wins) {
    const n = 1 + rng.int(3);
    for (let k = 0; k < n; k++) {
      const x = w.x + rng.next() * w.w;
      const ww = rng.range(0.08, 0.5);
      const len = rng.range(0.4, 1.6);
      const g = sx.createLinearGradient(0, p.py(w.y + w.h), 0, p.py(w.y + w.h + len));
      g.addColorStop(0, 'rgba(255,255,255,' + (0.5 * dirt).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      sx.fillStyle = g;
      sx.fillRect(p.px(x - ww / 2), p.py(w.y + w.h), p.px(ww), p.py(len));
    }
  }
  flush(sx);
  flush(p.cx);
  yield;
  const sd = readRGB(sx);
  const grime = yield* fbm(S, { period: 3, octaves: 4, seed: p.seed + 1 });
  const streak = yield* fbm(S, { period: 24, periodY: 2, octaves: 3, seed: p.seed + 2 });
  const fine = yield* fbm(S, { period: 64, octaves: 2, seed: p.seed + 3 });
  const img = p.cx.getImageData(0, 0, S, S);
  const md = readRGB(p.mx);
  const hd = readRGB(p.hx);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const M = new Float32Array(N);
  const topDirt = o.topDirt === undefined ? 0.25 : o.topDirt;
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    const fy = (y % (S / (o.floors || 1))) / (S / (o.floors || 1));
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const isWall = md[j + 2] > 128;
      let k = 1;
      if (isWall) {
        const s = sd[j] / 255 + sstep(0.62, 0.85, streak[i]) * 0.35 * dirt + (1 - fy) * topDirt * 0.1 * dirt;
        k = 1 - s * 0.35 + (grime[i] - 0.5) * 0.16 * (0.5 + dirt) + (fine[i] - 0.5) * 0.05 + (white(i, p.seed) - 0.5) * 0.04;
      } else k = 1 + (white(i, p.seed) - 0.5) * 0.02;
      d[j] *= k;
      d[j + 1] *= k;
      d[j + 2] *= k * (isWall ? 0.995 : 1);
      H[i] = hd[j] / 255 + (isWall ? (fine[i] - 0.5) * 0.02 + (white(i, p.seed + 5) - 0.5) * 0.01 : 0);
      R[i] = clamp01(md[j] / 255 + (isWall ? (grime[i] - 0.5) * 0.1 : 0));
      M[i] = md[j + 1] / 255;
    }
    if (S2.due()) yield;
  }
  const map = makeCanvas(S);
  map.getContext('2d').putImageData(img, 0, 0);
  yield;
  const half = Math.max(64, S / 2);
  const normalMap = yield* normalCanvas(H, S, o.normal || 6, { outSize: half });
  const ao = yield* cavity(H, S, 3, 1.6);
  const roughnessMap = yield* ormCanvas(S, { ao, rough: R, metal: M, outSize: half });
  const emissiveMap = yield* windowData(p, half, o);
  return {
    map, normalMap, roughnessMap, emissiveMap,
    meta: { tileW: p.W, tileH: p.H, floors: o.floors, bays: o.bays, groundFloor: o.groundFloor || null, litRatio: o.litRatio || 0.5, kind: 'facade', family: o.family, fascia: o.fascia || null },
  };
}

/** RGBA window data (rows bottom-up for a DataTexture): RGB light, A rank */
function* windowData(p, size, o) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const k = size / p.S;
  const rng = new RNG(p.seed + 99);
  const warmBias = o.warm === undefined ? 0.6 : o.warm;
  // rank margin (size/256 texels, RGB stays 0): bilinear / first-mip lookups at a window's border
  // read that window's rank instead of a blend with the 255 "never" background
  const M = Math.max(1, Math.round(size / 256));
  for (const w of p.wins) {
    const x0 = Math.max(0, Math.round(p.px(w.x) * k) - M);
    const x1 = Math.min(size, Math.round(p.px(w.x + w.w) * k) + M);
    const y0 = Math.max(0, Math.round(p.py(w.y) * k) - M);
    const y1 = Math.min(size, Math.round(p.py(w.y + w.h) * k) + M);
    const rank = Math.round(w.rank * 254);
    for (let y = y0; y < y1; y++) for (let x = x0, j = ((size - 1 - y) * size + x0) * 4 + 3; x < x1; x++, j += 4) data[j] = rank;
  }
  for (const w of p.wins) {
    const x0 = Math.max(0, Math.round(p.px(w.x) * k));
    const x1 = Math.min(size, Math.round(p.px(w.x + w.w) * k));
    const y0 = Math.max(0, Math.round(p.py(w.y) * k));
    const y1 = Math.min(size, Math.round(p.py(w.y + w.h) * k));
    if (x1 <= x0 || y1 <= y0) continue;
    let pal = w.light ? LIGHTS[w.light] : rng.next() < warmBias ? LIGHTS.warm : rng.chance(0.25) ? LIGHTS.neutral : LIGHTS.cool;
    if (!w.light && rng.chance(0.06)) pal = LIGHTS.tv;
    const lc = pal[rng.int(pal.length)];
    const lr = (lc >> 16) & 255;
    const lg = (lc >> 8) & 255;
    const lb = lc & 255;
    const cr = (w.ccol >> 16) & 255;
    const cg = (w.ccol >> 8) & 255;
    const cb = w.ccol & 255;
    const rank = Math.round(w.rank * 254);
    const bright = w.bright * (0.55 + rng.next() * 0.45);
    const lampX = rng.next();
    for (let y = y0; y < y1; y++) {
      const v = (y - y0) / Math.max(1, y1 - y0 - 1);
      // ceiling falloff: brighter near the top
      let lv = 0.72 + 0.28 * (1 - v);
      if (w.blinds > 0 && v < w.blinds) lv *= ((y & 3) < 2 ? 0.5 : 0.3);
      if (w.grid && ((y - y0) % Math.max(2, Math.round((y1 - y0) / w.grid))) === 0) lv *= 1.4;
      const row = (size - 1 - y) * size;
      for (let x = x0; x < x1; x++) {
        const u = (x - x0) / Math.max(1, x1 - x0 - 1);
        let r = lr;
        let g = lg;
        let b = lb;
        let f = lv * bright * (0.85 + 0.15 * (1 - Math.abs(u - lampX)));
        if (w.curtain > 0 && (u < w.curtain / 2 || u > 1 - w.curtain / 2)) {
          // light through the curtain fabric: tinted and dimmer
          r = (r * cr) / 255;
          g = (g * cg) / 255;
          b = (b * cb) / 255;
          f *= 0.55;
        }
        const j = (row + x) * 4;
        data[j] = Math.min(255, r * f);
        data[j + 1] = Math.min(255, g * f);
        data[j + 2] = Math.min(255, b * f);
        data[j + 3] = rank;
      }
    }
  }
  yield;
  return { data, width: size, height: size };
}

// ------------------------------------------------------------------------------------------------
// Facade families
// ------------------------------------------------------------------------------------------------

const S_FACADE = 512;

function* facadeOffice(key, seed, v) {
  const S = texSize(S_FACADE);
  const bays = 4;
  const floors = 4;
  const bw = [3.2, 3.2, 3.0, 3.2][v - 1];
  const fh = [3.8, 3.8, 3.9, 3.8][v - 1];
  const p = new FP(S, bays * bw, floors * fh, seed);
  const rng = p.rng;
  if (v === 1) {
    // warm stone cladding, punched windows with deep reveals, blinds
    wall(p, 'stone', 0xc4b9a6, { joint: 0xa0968a, pw: bw / 2, ph: fh / 4 });
    yield* p.breath();
    for (let f = 0; f < floors; f++) {
    yield* p.breath();
      for (let b = 0; b < bays; b++) {
        const x = b * bw + bw * 0.16;
        const y = f * fh + fh * 0.22;
        const w = bw * 0.68;
        const h = fh * 0.6;
        p.rect(x - 0.08, y - 0.08, w + 0.16, h + 0.16, 0x8c847a, 90, 0.8, 0);
        pane(p, x, y, w, h, { tint: 0x26323e, blinds: rng.chance(0.75) ? rng.range(0.1, 0.9) : 0, curtain: 0, light: 'cool', refl: 0.28 });
        frame(p, x, y, w, h, { fw: 0.06, cols: 2, color: 0x5c6167 });
        sill(p, x, y + h + 0.08, w, 0xc4b9a6);
      }
    }
  } else if (v === 2) {
    // ribbon windows: light spandrel bands + continuous glazing
    wall(p, 'panel', 0xb9bcbd, { pw: bw / 2, ph: fh * 0.4 });
    yield* p.breath();
    for (let f = 0; f < floors; f++) {
    yield* p.breath();
      const y = f * fh + fh * 0.36;
      const h = fh * 0.54;
      p.rect(0, y - 0.05, p.W, h + 0.1, 0x6e7378, 95, 0.4, 0.6);
      for (let b = 0; b < bays * 2; b++) {
        const x = b * (bw / 2) + 0.04;
        pane(p, x, y, bw / 2 - 0.08, h, { tint: 0x2a3a48, blinds: rng.chance(0.6) ? rng.range(0.15, 0.7) : 0, curtain: 0, light: 'cool', refl: 0.3 });
      }
      p.rect(0, y + h + 0.05, p.W, 0.08, 0xd4d6d6, 175, 0.6, 0);
    }
  } else if (v === 3) {
    // dark granite grid with vertical fins, bronze glass
    wall(p, 'stone', 0x4a4b4f, { joint: 0x353639, pw: bw, ph: fh / 2, rough: 0.45 });
    yield* p.breath();
    for (let f = 0; f < floors; f++) {
    yield* p.breath();
      for (let b = 0; b < bays; b++) {
        const x = b * bw + bw * 0.12;
        const y = f * fh + fh * 0.12;
        const w = bw * 0.76;
        const h = fh * 0.76;
        pane(p, x, y, w, h, { tint: 0x2d261e, blinds: rng.chance(0.5) ? rng.range(0.1, 0.6) : 0, curtain: 0, light: 'neutral', refl: 0.35, metal: 0.55 });
        frame(p, x, y, w, h, { fw: 0.05, cols: 3, rows: 2, transom: 0.78, color: 0x2e2a26 });
      }
    }
    for (let b = 0; b <= bays; b++) {
      const x = b * bw - 0.12;
      p.rect(x, 0, 0.24, p.H, 0x5a5b60, 215, 0.35, 0.1);
      p.shadeRect(x + 0.24, 0, 0.12, p.H, 'rgba(0,0,0,0.22)');
    }
  } else {
    // white metal panels + horizontal sun louvres
    wall(p, 'panel', 0xe4e5e2, { pw: bw / 2, ph: fh / 3, rough: 0.5 });
    yield* p.breath();
    for (let f = 0; f < floors; f++) {
    yield* p.breath();
      for (let b = 0; b < bays; b++) {
        const x = b * bw + bw * 0.1;
        const y = f * fh + fh * 0.3;
        const w = bw * 0.8;
        const h = fh * 0.56;
        pane(p, x, y, w, h, { tint: 0x253442, blinds: rng.chance(0.6) ? rng.range(0.1, 0.8) : 0, curtain: 0, light: 'cool', refl: 0.3 });
        frame(p, x, y, w, h, { fw: 0.045, cols: 2, color: 0xa3a8ad });
      }
      // louvre band above windows
      for (let k = 0; k < 3; k++) {
        const y = f * fh + fh * 0.08 + k * 0.17;
        p.rect(0, y, p.W, 0.07, 0xf2f2ef, 205, 0.45, 0.3);
        p.shadeRect(0, y + 0.07, p.W, 0.07, 'rgba(0,0,0,0.2)');
      }
    }
  }
  return yield* finishFacade(p, { floors, bays, family: 'office', litRatio: 0.6, warm: 0.15, dirt: v === 3 ? 0.2 : 0.45, groundFloor: 'facade_shop_' + (1 + (v % 4)) });
}

function* facadeGlass(key, seed, v) {
  const S = texSize(S_FACADE);
  const bays = 4;
  const floors = 4;
  const bw = 3.0;
  const fh = 3.9;
  const p = new FP(S, bays * bw, floors * fh, seed);
  const rng = p.rng;
  const tints = [0x1f3a52, 0x1d4a48, 0x3a3127];
  const mull = [0x9aa3ab, 0x7b8a88, 0xb9b3a8];
  const tint = tints[v - 1];
  wall(p, 'paint', shade(tint, 0.8), { rough: 0.2 });
  yield* p.breath();
  p.rect(0, 0, p.W, p.H, null, 128, 0.1, 0.6, false);
  for (let f = 0; f < floors; f++) {
    yield* p.breath();
    // spandrel (opaque glass at slab level)
    const sp = fh * (v === 3 ? 0.3 : 0.22);
    const yS = f * fh + fh - sp;
    for (let b = 0; b < bays * 2; b++) {
      const x = b * (bw / 2);
      const k = 0.92 + rng.next() * 0.16;
      pane(p, x + 0.02, f * fh + 0.02, bw / 2 - 0.04, fh - sp - 0.04, {
        tint: shade(tint, k), refl: 0.3, metal: v === 3 ? 0.75 : 0.85, rough: 0.03 + rng.next() * 0.05, depth: 120,
        blinds: rng.chance(0.3) ? rng.range(0.1, 0.5) : 0, curtain: 0, light: 'cool', grid: 3,
      });
      p.rect(x + 0.02, yS + 0.02, bw / 2 - 0.04, sp - 0.04, shade(tint, 0.62 * k), 125, 0.08, 0.8);
      p.grad(x + 0.02, yS + 0.02, bw / 2 - 0.04, sp - 0.04, [[0, 'rgba(160,190,210,0.18)'], [1, 'rgba(0,0,0,0.0)']]);
    }
    p.rect(0, yS - 0.03, p.W, 0.06, mull[v - 1], 160, 0.25, 0.9);
  }
  // mullions
  const step = v === 2 ? bw : bw / 2;
  for (let x = 0; x <= p.W + 0.01; x += step) {
    const fw = v === 2 ? 0.16 : 0.07;
    p.rect(x - fw / 2, 0, fw, p.H, mull[v - 1], v === 2 ? 220 : 165, 0.25, 0.9);
    if (v === 2) p.shadeRect(x + fw / 2, 0, 0.1, p.H, 'rgba(0,0,0,0.25)');
  }
  if (v === 2) for (let x = bw / 2; x < p.W; x += bw) p.rect(x - 0.025, 0, 0.05, p.H, mull[1], 150, 0.25, 0.9);
  for (let f = 0; f <= floors; f++) p.rect(0, f * fh - 0.035, p.W, 0.07, shade(mull[v - 1], 0.9), 160, 0.25, 0.9);
  return yield* finishFacade(p, { floors, bays, family: 'glass', litRatio: 0.55, warm: 0.1, dirt: 0.08, normal: 4, groundFloor: 'facade_shop_4' });
}

function* facadeApartment(key, seed, v) {
  const S = texSize(S_FACADE);
  const bays = 4;
  const floors = 4;
  const bw = 3.6;
  const fh = 2.95;
  const p = new FP(S, bays * bw, floors * fh, seed);
  const rng = p.rng;
  const walls = [[0xd8ccb4, 'tile'], [0xeceae3, 'paint'], [0x9a6f55, 'tile'], [0xb3b0a8, 'concrete']];
  const [wc, wt] = walls[v - 1];
  wall(p, wt, wc, { rough: 0.85 });
  yield* p.breath();
  for (let f = 0; f < floors; f++) {
    yield* p.breath();
    const fy = f * fh;
    for (let b = 0; b < bays; b++) {
      const bx = b * bw;
      // recessed balcony: back wall, sliding doors
      p.rect(bx + 0.12, fy + 0.05, bw - 0.24, fh - 0.28, shade(wc, 0.8), 80, 0.85, 0, true);
      const dx = bx + 0.45;
      const dw = bw - 0.9;
      const dy = fy + 0.35;
      const dh = fh * 0.72;
      pane(p, dx, dy, dw, dh, { tint: 0x2a3138, refl: 0.2, depth: 60, light: rng.chance(0.85) ? 'warm' : 'cool' });
      frame(p, dx, dy, dw, dh, { fw: 0.05, cols: 2, color: 0xb8bcc0, ht: 95 });
      // AC unit on some balconies
      if (rng.chance(0.55)) {
        const ax = bx + (rng.chance(0.5) ? 0.2 : bw - 0.95);
        const ay = fy + fh - 0.9;
        p.rect(ax, ay, 0.75, 0.55, 0xe9e8e2, 170, 0.55, 0.1);
        p.cx.fillStyle = 'rgba(60,60,60,0.55)';
        p.cx.beginPath();
        p.cx.arc(p.px(ax + 0.48), p.py(ay + 0.27), p.px(0.19), 0, 6.283);
        p.cx.fill();
        for (let g = 0; g < 5; g++) p.shadeRect(ax + 0.3, ay + 0.1 + g * 0.08, 0.36, 0.02, 'rgba(200,200,200,0.5)');
      }
      // laundry on a pole
      if (rng.chance(v === 4 ? 0.35 : 0.5)) {
        const py = fy + 0.42;
        p.rect(bx + 0.3, py, bw - 0.6, 0.025, 0x9a9da0, 175, 0.4, 0.8);
        let x = bx + 0.4 + rng.next() * 0.3;
        while (x < bx + bw - 0.7) {
          const w = rng.range(0.25, 0.6);
          const h = rng.range(0.4, 0.95);
          const c = LAUNDRY[rng.int(LAUNDRY.length)];
          p.rect(x, py + 0.02, w, h, c, 150, 0.95, 0, false);
          p.grad(x, py + 0.02, w, h, [[0, 'rgba(255,255,255,0.12)'], [1, 'rgba(0,0,0,0.22)']]);
          x += w + rng.range(0.05, 0.35);
        }
      }
      // partition board between units
      p.rect(bx + bw - 0.08, fy, 0.16, fh - 0.15, 0xd9d6cc, 150, 0.7, 0, false);
    }
    // balcony slab + railing
    const ry = fy + fh - 1.25;
    if (v === 1 || v === 2) {
      // frosted glass / bar railing
      for (let b = 0; b < bays; b++) {
        const bx = b * bw;
        if (v === 1) {
          p.rect(bx + 0.1, ry, bw - 0.2, 1.0, 'rgba(225,232,236,0.62)', 175, 0.3, 0.1, false);
          p.rect(bx + 0.1, ry, bw - 0.2, 0.06, 0xc8ccd0, 200, 0.3, 0.8);
        } else {
          p.rect(bx + 0.1, ry, bw - 0.2, 0.06, 0x8a9096, 200, 0.35, 0.8);
          for (let x = bx + 0.15; x < bx + bw - 0.1; x += 0.12) p.rect(x, ry, 0.025, 1.0, 0x8a9096, 190, 0.35, 0.8);
        }
      }
    } else {
      // solid parapet with a coping line
      p.rect(0, ry, p.W, 1.05, shade(wc, 1.03), 185, 0.85, 0, true);
      p.rect(0, ry, p.W, 0.08, shade(wc, 1.15), 200, 0.8, 0, true);
    }
    p.rect(0, fy + fh - 0.22, p.W, 0.22, shade(wc, 0.92), 190, 0.88, 0, true);
    p.shadeRect(0, fy + fh, p.W, 0.12, 'rgba(0,0,0,0.25)');
  }
  return yield* finishFacade(p, { floors, bays, family: 'apartment', litRatio: 0.62, warm: 0.8, dirt: v === 4 ? 0.8 : 0.5, normal: 5, groundFloor: v === 4 ? null : 'facade_shop_' + v });
}

function* facadeHouse(key, seed, v) {
  const S = texSize(S_FACADE);
  const bays = 2;
  const floors = 2;
  const bw = 3.6;
  const fh = 2.9;
  const p = new FP(S, bays * bw, floors * fh, seed);
  const rng = p.rng;
  const W = [[0xe7dfcd, 'siding'], [0xf0ece2, 'plaster'], [0x8e9ca6, 'siding'], [0xa27f62, 'brick']][v - 1];
  wall(p, W[1], W[0], { board: 0.18 });
  yield* p.breath();
  const trim = [0xffffff, 0x6b4a32, 0xe9ecee, 0xd8d0c2][v - 1];
  for (let f = 0; f < floors; f++) {
    yield* p.breath();
    for (let b = 0; b < bays; b++) {
      const big = f === 1 && b === 0;
      const w = big ? 2.2 : 1.5;
      const h = big ? 2.0 : 1.15;
      const x = b * bw + (bw - w) / 2;
      const y = f * fh + (big ? 0.55 : 0.75);
      p.rect(x - 0.08, y - 0.08, w + 0.16, h + 0.16, trim, 165, 0.6, 0);
      pane(p, x, y, w, h, { tint: 0x2b3036, refl: 0.25, depth: 75, light: 'warm' });
      frame(p, x, y, w, h, { fw: 0.045, cols: 2, color: 0xc8c8c4, ht: 140 });
      if (!big && rng.chance(0.5)) {
        // face grille (menkoshi): vertical aluminium bars
        for (let k = 0; k < 9; k++) p.rect(x + 0.06 + k * ((w - 0.12) / 8), y, 0.03, h, 0xa7abaf, 190, 0.35, 0.85);
        p.rect(x, y + 0.08, w, 0.03, 0xa7abaf, 190, 0.35, 0.85);
        p.rect(x, y + h - 0.12, w, 0.03, 0xa7abaf, 190, 0.35, 0.85);
      }
      if (big || rng.chance(0.4)) {
        // shutter box (amado) above the window
        p.rect(x - 0.12, y - 0.36, w + 0.24, 0.26, 0xd5d3cc, 200, 0.55, 0.2);
        p.shadeRect(x - 0.12, y - 0.1, w + 0.24, 0.06, 'rgba(0,0,0,0.25)');
      }
      sill(p, x, y + h + 0.08, w, trim);
    }
  }
  // floor band
  p.rect(0, fh - 0.12, p.W, 0.12, shade(W[0], 0.85), 170, 0.7, 0, true);
  return yield* finishFacade(p, { floors, bays, family: 'house', litRatio: 0.55, warm: 0.9, dirt: 0.35, normal: 5 });
}

const SHOP_NOREN = ['めし', 'そば', 'うどん', '酒', 'おでん', '甘味'];

function* facadeShop(key, seed, v) {
  const S = texSize(S_FACADE);
  const p = new FP(S, 7.2, 4.4, seed);
  const rng = p.rng;
  const W = p.W;
  const H = p.H;
  const fascia = { y0: 0.05 / H, y1: 1.0 / H };
  if (v === 1) {
    // convenience-store-like glass front: bright shelves, white fascia with colour stripes
    wall(p, 'panel', 0xe9e8e4, { pw: 1.2, ph: 0.6, rough: 0.5 });
    yield* p.breath();
    p.rect(0, 0.05, W, 0.95, 0xf6f6f2, 180, 0.4, 0, true);
    p.rect(0, 0.62, W, 0.1, 0x2a9d5c, 180, 0.4, 0, true);
    p.rect(0, 0.74, W, 0.1, 0xe94e3c, 180, 0.4, 0, true);
    const y = 1.25;
    const h = H - y - 0.12;
    pane(p, 0.15, y, W - 0.3, h, { tint: 0x8a9294, refl: 0, curtain: 0, light: 'cool', bright: 1.6, shopLight: true, metal: 0.2 });
    shelves(p, 0.15, y, W - 0.3, h, rng);
    p.grad(0.15, y, W - 0.3, h, [[0, 'rgba(225,235,245,0.28)'], [0.5, 'rgba(255,255,255,0.06)'], [1, 'rgba(0,0,0,0.08)']]);
    frame(p, 0.15, y, W - 0.3, h, { fw: 0.07, cols: 4, color: 0xb9bdc0, rows: 2, transom: 0.12 });
    p.rect(W / 2 - 0.9, y + 0.4, 1.8, h - 0.4, 'rgba(255,255,255,0.12)', null);
  } else if (v === 2) {
    // restaurant: dark wood, vertical lattice, noren curtain, warm light
    wall(p, 'paint', 0x3b2a1e, { rough: 0.7 });
    yield* p.breath();
    p.rect(0, 0.05, W, 0.95, 0x2a1e15, 175, 0.6, 0, true);
    for (let x = 0.1; x < W; x += 0.09) p.rect(x, 0.08, 0.02, 0.9, 0x4a3626, 185, 0.6, 0, true);
    const y = 1.15;
    const h = H - y - 0.05;
    // lattice window (left) + entrance with noren (right)
    pane(p, 0.2, y + 0.2, W * 0.55, h - 0.5, { tint: 0x5a3a20, refl: 0.05, curtain: 0, light: 'warm', bright: 1.3, shopLight: true });
    for (let x = 0.2; x < 0.2 + W * 0.55; x += 0.07) p.rect(x, y + 0.2, 0.035, h - 0.5, 0x6b4a2e, 200, 0.65, 0, false);
    const ex = W * 0.62;
    const ew = W * 0.33;
    pane(p, ex, y, ew, h, { tint: 0x6a4424, refl: 0.05, curtain: 0, light: 'warm', bright: 1.5, shopLight: true });
    // noren: dark indigo with white text, split into 3 flaps
    const nh = h * 0.42;
    const ncol = rng.pick([0x1f2a44, 0x6b1f1f, 0x2d3b2a]);
    for (let k = 0; k < 3; k++) {
      p.rect(ex + (k * ew) / 3 + 0.02, y, ew / 3 - 0.04, nh, ncol, 170, 0.95, 0, false);
      p.grad(ex + (k * ew) / 3 + 0.02, y, ew / 3 - 0.04, nh, [[0, 'rgba(0,0,0,0.15)'], [0.5, 'rgba(255,255,255,0.05)'], [1, 'rgba(0,0,0,0.2)']]);
    }
    p.cx.fillStyle = '#f2efe6';
    fillTextFit(p.cx, rng.pick(SHOP_NOREN), p.px(ex + ew / 2), p.py(y + nh * 0.55), p.px(ew * 0.85), p.py(nh * 0.5), { family: FONT_SERIF, weight: '700' });
    p.rect(ex - 0.06, y - 0.06, ew + 0.12, 0.08, 0x2a1d14, 210, 0.6, 0, false);
    // paper lantern glow spot
    p.cx.fillStyle = 'rgba(255,200,120,0.0)';
  } else if (v === 3) {
    // metal roll shutter (mostly closed) + side door
    wall(p, 'tile', 0xbfb6a8, { rough: 0.8 });
    yield* p.breath();
    p.rect(0, 0.05, W, 0.95, 0x6b7f8e, 175, 0.5, 0.3, true);
    const sx = 0.2;
    const sw = W * 0.68;
    const y = 1.2;
    const h = H - y;
    p.rect(sx - 0.1, y - 0.25, sw + 0.2, 0.25, 0x9a9fa3, 195, 0.45, 0.7);
    for (let yy = y; yy < y + h; yy += 0.065) {
      p.rect(sx, yy, sw, 0.04, 0xa9adb0, 150, 0.45, 0.75, false);
      p.rect(sx, yy + 0.04, sw, 0.025, 0x7a7f84, 110, 0.5, 0.7, false);
    }
    p.grad(sx, y, sw, h, [[0, 'rgba(0,0,0,0)'], [0.8, 'rgba(0,0,0,0.05)'], [1, 'rgba(40,30,20,0.35)']]);
    const dx = sx + sw + 0.35;
    const dw = W - dx - 0.25;
    pane(p, dx, y + 0.4, dw, h - 0.4, { tint: 0x30343a, refl: 0.2, curtain: 0, light: 'neutral', bright: 0.9 });
    frame(p, dx, y + 0.4, dw, h - 0.4, { fw: 0.05, rows: 2, transom: 0.35, color: 0x7b8085 });
  } else {
    // café / boutique: big panes, striped awning, planters
    wall(p, 'brick', 0x8c4f3c, { joint: 0xb9ad9c });
    yield* p.breath();
    p.rect(0, 0.05, W, 0.9, 0x1e2a26, 175, 0.5, 0, true);
    const y = 1.55;
    const h = H - y - 0.35;
    pane(p, 0.25, y, W * 0.6, h, { tint: 0x4a3828, refl: 0.2, curtain: 0, light: 'warm', bright: 1.4, shopLight: true });
    frame(p, 0.25, y, W * 0.6, h, { fw: 0.06, cols: 3, color: 0x1e2a26, metal: 0.4 });
    const dx = W * 0.72;
    pane(p, dx, y - 0.2, W * 0.22, h + 0.2, { tint: 0x4a3828, refl: 0.2, curtain: 0, light: 'warm', bright: 1.2, shopLight: true });
    frame(p, dx, y - 0.2, W * 0.22, h + 0.2, { fw: 0.07, color: 0x1e2a26, metal: 0.4 });
    // awning stripes with scalloped edge shadow
    const ay = 1.0;
    const ah = 0.5;
    const ac = rng.pick([[0x1f5f4a, 0xefe9dc], [0xa83232, 0xf2ede2], [0x2b4a7a, 0xf1eee6]]);
    for (let x = 0, k = 0; x < W; x += 0.3, k++) p.rect(x, ay, 0.3, ah, k % 2 ? ac[1] : ac[0], 210, 0.9, 0, false);
    p.grad(0, ay, W, ah, [[0, 'rgba(255,255,255,0.12)'], [1, 'rgba(0,0,0,0.25)']]);
    p.shadeRect(0, ay + ah, W, 0.25, 'rgba(0,0,0,0.3)');
    // planters
    for (const px of [0.3, W * 0.55]) {
      p.rect(px, H - 0.45, 0.9, 0.45, 0x5a5048, 175, 0.8, 0, false);
      for (let k = 0; k < 14; k++) {
        p.cx.fillStyle = css(mixHex(0x2f5d2a, 0x6f9a3a, rng.next()));
        p.cx.beginPath();
        p.cx.arc(p.px(px + 0.1 + rng.next() * 0.7), p.py(H - 0.5 - rng.next() * 0.3), p.px(0.09 + rng.next() * 0.07), 0, 6.283);
        p.cx.fill();
      }
    }
  }
  return yield* finishFacade(p, { floors: 1, bays: 1, family: 'shop', litRatio: 0.92, warm: 0.7, dirt: 0.3, normal: 5, fascia });
}

function shelves(p, x, y, w, h, rng) {
  // colourful product rows seen through a shop window (bright interior)
  p.grad(x, y, w, h, [[0, 0xf4f6f4], [1, 0xd9dcd8]]);
  const rows = 5;
  for (let r = 0; r < rows; r++) {
    const sy = y + 0.35 + r * ((h - 0.5) / rows);
    p.rect(x, sy, w, 0.03, 0xb0b4b6, null);
    let xx = x + 0.05;
    while (xx < x + w - 0.05) {
      const pw = rng.range(0.04, 0.12);
      const ph = rng.range(0.12, 0.3) * ((h - 0.5) / rows) / 0.35;
      p.rect(xx, sy - ph, pw, ph, LAUNDRY[rng.int(LAUNDRY.length)], null);
      xx += pw + 0.01;
    }
  }
}

function* facadeIndustrial(key, seed, v) {
  const S = texSize(S_FACADE);
  const bays = 2;
  const p = new FP(S, 10, 8, seed);
  const rng = p.rng;
  if (v === 1) {
    wall(p, 'corrugated', 0xb1b6b8, { rough: 0.5 });
    yield* p.breath();
    p.rect(0, 0, p.W, p.H, null, null, 0.45, 0.65, true);
    for (let b = 0; b < 5; b++) {
      const x = b * 2 + 0.2;
      pane(p, x, 1.1, 1.6, 0.8, { tint: 0x3a4652, refl: 0.3, curtain: 0, light: 'cool', bright: 0.8 });
      frame(p, x, 1.1, 1.6, 0.8, { fw: 0.05, cols: 2, color: 0x8a9095 });
    }
    rust(p, rng, 6);
  } else if (v === 2) {
    wall(p, 'panel', 0xa9a59c, { pw: 2.5, ph: 1.6, rough: 0.9 });
    yield* p.breath();
    for (let b = 0; b < bays; b++) {
      const x = b * 5 + 0.6;
      // roll-up door
      p.rect(x - 0.15, 3.1, 3.8, 0.3, 0x6b6f73, 200, 0.5, 0.6);
      for (let yy = 3.4; yy < p.H; yy += 0.1) {
        p.rect(x, yy, 3.5, 0.07, 0x9ea3a6, 150, 0.45, 0.6, false);
        p.rect(x, yy + 0.07, 3.5, 0.03, 0x6e7378, 105, 0.5, 0.6, false);
      }
      pane(p, x + 3.9, 1.0, 0.7, 1.2, { tint: 0x323c46, refl: 0.25, curtain: 0, light: 'cool', bright: 0.8 });
      frame(p, x + 3.9, 1.0, 0.7, 1.2, { fw: 0.05, color: 0x7b8085 });
      // hazard stripes at the door edge
      for (let k = 0; k < 8; k++) p.rect(x - 0.15 + k * 0.48, 3.1, 0.24, 0.3, k % 2 ? 0x1c1c1c : 0xe8b923, 200, 0.6, 0, false);
    }
    rust(p, rng, 3);
  } else {
    const col = rng.pick([0x3f6f8f, 0x4d7a5c, 0x8a3f33]);
    wall(p, 'ribbed', col, { rough: 0.45 });
    yield* p.breath();
    p.rect(0, 0, p.W, p.H, null, null, 0.45, 0.4, true);
    p.rect(0, 0, p.W, 0.8, shade(col, 0.8), 160, 0.5, 0.4, true);
    for (let b = 0; b < 4; b++) {
      const x = b * 2.5 + 0.5;
      pane(p, x, 1.4, 1.5, 1.0, { tint: 0x2e3a44, refl: 0.3, curtain: 0, light: 'cool', bright: 0.8 });
      frame(p, x, 1.4, 1.5, 1.0, { fw: 0.05, cols: 3, color: 0xd0d0cc });
    }
    rust(p, rng, 10);
  }
  return yield* finishFacade(p, { floors: 2, bays, family: 'industrial', litRatio: 0.35, warm: 0.2, dirt: 0.8, normal: 5 });
}

function rust(p, rng, n) {
  for (let k = 0; k < n; k++) {
    const x = rng.next() * p.W;
    const y = rng.next() * p.H * 0.7;
    const w = rng.range(0.05, 0.3);
    const len = rng.range(0.8, 3);
    const g = p.cx.createLinearGradient(0, p.py(y), 0, p.py(y + len));
    g.addColorStop(0, 'rgba(120,58,26,0.55)');
    g.addColorStop(1, 'rgba(120,58,26,0)');
    p.cx.fillStyle = g;
    p.cx.fillRect(p.px(x), p.py(y), p.px(w), p.py(len));
  }
}

function* facadeOld(key, seed, v) {
  const S = texSize(S_FACADE);
  const p = new FP(S, 5.4, 6.0, seed);
  const rng = p.rng;
  const W = p.W;
  if (v === 1) {
    // machiya: plaster upper floor with mushiko slats, dark wood lattice ground floor
    wall(p, 'plaster', 0xd9cbb0, { rough: 0.9 });
    yield* p.breath();
    const wood = 0x3b2a1d;
    p.rect(0, 0, W, 0.25, wood, 170, 0.7, 0, false);
    p.rect(0, 2.55, W, 0.3, wood, 190, 0.7, 0, false);
    // small roof eave between floors
    p.rect(0, 2.85, W, 0.35, 0x2f3338, 215, 0.5, 0.2, false);
    for (let x = 0; x < W; x += 0.16) p.rect(x, 2.85, 0.08, 0.35, 0x3a3f45, 225, 0.5, 0.2, false);
    p.shadeRect(0, 3.2, W, 0.2, 'rgba(0,0,0,0.35)');
    // mushiko windows
    for (const x of [0.6, 3.1]) {
      const w = 1.7;
      pane(p, x, 0.75, w, 1.1, { tint: 0x2a2016, refl: 0.02, curtain: 0, light: 'warm', bright: 0.9 });
      for (let k = 0; k < 9; k++) p.rect(x + k * (w / 8.5), 0.75, 0.09, 1.1, 0xcfc0a2, 175, 0.9, 0, true);
    }
    // posts
    for (const x of [0, W / 2, W - 0.14]) p.rect(x, 3.2, 0.14, p.H - 3.2, wood, 200, 0.7, 0, false);
    // koshi lattice ground floor
    pane(p, 0.14, 3.4, W / 2 - 0.14, p.H - 3.4, { tint: 0x5a3a1c, refl: 0.02, curtain: 0, light: 'warm', bright: 1.2, shopLight: true });
    pane(p, W / 2 + 0.14, 3.4, W / 2 - 0.28, p.H - 3.4, { tint: 0x5a3a1c, refl: 0.02, curtain: 0, light: 'warm', bright: 1.2, shopLight: true });
    for (let x = 0.14; x < W - 0.14; x += 0.075) p.rect(x, 3.4, 0.04, p.H - 3.4, 0x4a3524, 205, 0.7, 0, false);
    p.rect(0, 3.4, W, 0.06, wood, 205, 0.7, 0, false);
  } else {
    // kura: white plaster upper, namako-kabe lower, small shuttered windows
    wall(p, 'plaster', 0xf0ece2, { rough: 0.85 });
    yield* p.breath();
    const ny = 3.2;
    p.rect(0, ny, W, p.H - ny, 0x2c2e31, 150, 0.5, 0, true);
    const t = 0.3;
    p.cx.save();
    p.cx.beginPath();
    p.cx.rect(0, p.py(ny), p.S, p.S - p.py(ny));
    p.cx.clip();
    p.hx.save();
    p.hx.beginPath();
    p.hx.rect(0, p.py(ny), p.S, p.S - p.py(ny));
    p.hx.clip();
    for (let k = -30; k < 40; k++) {
      for (const dir of [1, -1]) {
        p.cx.strokeStyle = '#e9e6df';
        p.hx.strokeStyle = 'rgb(200,200,200)';
        p.cx.lineWidth = p.hx.lineWidth = p.px(0.05);
        for (const ctx of [p.cx, p.hx]) {
          ctx.beginPath();
          ctx.moveTo(p.px(k * t), p.py(ny));
          ctx.lineTo(p.px(k * t + dir * (p.H - ny)), p.py(p.H));
          ctx.stroke();
        }
      }
    }
    p.cx.restore();
    p.hx.restore();
    p.rect(0, ny - 0.12, W, 0.14, 0x3a3c40, 200, 0.5, 0, false);
    for (const x of [1.0, 3.6]) {
      pane(p, x, 1.0, 0.9, 0.9, { tint: 0x2a2520, refl: 0.02, curtain: 0, light: 'warm', bright: 0.8 });
      for (let k = 0; k < 4; k++) p.rect(x + 0.05 + k * 0.25, 1.0, 0.05, 0.9, 0x2a2b2e, 190, 0.6, 0.5, false);
      p.rect(x - 0.25, 0.85, 1.4, 1.2, null, 190, null);
      p.rect(x - 0.25, 0.85, 0.22, 1.2, 0xe6e2d8, 200, 0.8, 0, true);
      p.rect(x + 0.93, 0.85, 0.22, 1.2, 0xe6e2d8, 200, 0.8, 0, true);
    }
    rng.next();
  }
  return yield* finishFacade(p, { floors: 2, bays: 2, family: 'old', litRatio: 0.6, warm: 1, dirt: 0.5, normal: 5 });
}

// ------------------------------------------------------------------------------------------------
// Building materials
// ------------------------------------------------------------------------------------------------

function newImg(S) {
  return new ImageData(S, S);
}

/** generic tiling material from a painter callback on (colour ctx, height ctx) + noise finish */
function* painted(seed, S, draw, o) {
  const c = makeCanvas(S);
  const h = makeCanvas(S);
  const cx = c.getContext('2d');
  const hx = h.getContext('2d');
  hx.fillStyle = 'rgb(128,128,128)';
  hx.fillRect(0, 0, S, S);
  const rng = new RNG(seed);
  const it = draw(cx, hx, S, rng);
  if (it && it.next) while (!it.next().done) yield;
  flush(cx);
  flush(hx);
  yield;
  const img = cx.getImageData(0, 0, S, S);
  const hd = readRGB(hx);
  const grime = yield* fbm(S, { period: o.grimePeriod || 3, octaves: 4, seed: seed + 1 });
  const fine = yield* fbm(S, { period: 48, octaves: 2, seed: seed + 2 });
  const N = S * S;
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const gk = o.grime === undefined ? 0.15 : o.grime;
  const SL = new Slicer();
  for (let i = 0; i < N; i++) {
    if ((i & 32767) === 0 && SL.due()) yield;
    const j = i * 4;
    const k = 1 + (grime[i] - 0.5) * gk * 2 + (fine[i] - 0.5) * 0.06 + (white(i, seed) - 0.5) * (o.grain === undefined ? 0.05 : o.grain);
    d[j] *= k;
    d[j + 1] *= k;
    d[j + 2] *= k;
    H[i] = hd[j] / 255 + (fine[i] - 0.5) * (o.bump || 0.03);
    R[i] = clamp01((o.rough === undefined ? 0.8 : o.rough) + (grime[i] - 0.5) * 0.12 + (o.roughFromH ? (H[i] - 0.5) * o.roughFromH : 0));
  }
  return yield* surfaceOut({ size: S, img, H, normal: o.normal || 4, rough: R, metal: o.metal || 0, aoK: o.aoK === undefined ? 1.8 : o.aoK, ormSize: S / 2, meta: Object.assign({ kind: 'material' }, o.meta) });
}

function* brick(key, seed) {
  return yield* painted(seed, texSize(512), (cx, hx, S, rng) => {
    const rows = 16;
    const bh = S / rows;
    const bw = bh * 3.1;
    cx.fillStyle = '#a59c8e';
    cx.fillRect(0, 0, S, S);
    hx.fillStyle = 'rgb(90,90,90)';
    hx.fillRect(0, 0, S, S);
    const cols = Math.round(S / bw);
    const w = S / cols;
    const tones = [0x8e4a35, 0x9c5640, 0x7d3f2e, 0xa5624a, 0x86503c, 0x6f3a2b];
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? w / 2 : 0;
      for (let c = -1; c < cols; c++) {
        const x = c * w + off + 1.5;
        const y = r * bh + 1.5;
        const col = tones[rng.int(tones.length)];
        cx.fillStyle = css(shade(col, 0.9 + rng.next() * 0.2));
        cx.fillRect(x, y, w - 3, bh - 3);
        // burnt edge / face variation
        cx.fillStyle = 'rgba(30,15,10,' + (rng.next() * 0.25).toFixed(2) + ')';
        cx.fillRect(x, y + bh * 0.6, w - 3, bh * 0.4 - 3);
        hx.fillStyle = 'rgb(170,170,170)';
        hx.fillRect(x + 1, y + 1, w - 5, bh - 5);
        hx.fillStyle = 'rgb(150,150,150)';
        hx.fillRect(x, y, w - 3, bh - 3);
        hx.fillStyle = 'rgb(172,172,172)';
        hx.fillRect(x + 1.5, y + 1.5, w - 6, bh - 6);
        if (c === -1 && off === 0) continue;
      }
      // wrap: the first row offset brick crosses the border — drawn by c=-1 and last
    }
  }, { rough: 0.86, normal: 5, grime: 0.12, meta: { tile: 2.4 } });
}

function* plaster(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const base = yield* fbm(S, { period: 6, octaves: 6, gain: 0.6, seed: seed + 1 });
  const trowel = yield* fbm(S, { period: 12, octaves: 3, mode: 'ridged', seed: seed + 2 });
  const stain = yield* fbm(S, { period: 3, periodY: 1, octaves: 4, seed: seed + 3 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const k = 0.97 + (base[i] - 0.5) * 0.1 + (trowel[i] - 0.5) * 0.06 - sstep(0.6, 0.85, stain[i]) * 0.12 + (white(i, seed) - 0.5) * 0.04;
    d[j] = 226 * k;
    d[j + 1] = 220 * k;
    d[j + 2] = 207 * k;
    d[j + 3] = 255;
    H[i] = base[i] * 0.6 + trowel[i] * 0.3 + white(i, seed + 1) * 0.1;
    R[i] = 0.88 + (base[i] - 0.5) * 0.1;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 2.5, rough: R, aoK: 1, ormSize: S / 2, meta: { tile: 3, kind: 'material' } });
}

function* wood(key, seed) {
  const dark = key === 'wood_dark';
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  // planks along V: 8 per tile (12 cm boards), per-plank tone + grain
  const grain = yield* fbm(S, { period: 3, periodY: 1, octaves: 4, seed: seed + 1 });
  const fine = yield* fbm(S, { period: 96, periodY: 6, octaves: 3, seed: seed + 2 });
  const knotsW = yield* worley(S, { period: 6, seed: seed + 3 });
  const planks = 8;
  const tones = [];
  for (let k = 0; k < planks; k++) tones.push([rng.range(0.85, 1.12), rng.next() * 50, rng.next()]);
  const ramp = lut(dark ? [[0, 0x24170e], [0.5, 0x3d2a1b], [1, 0x5a3f28]] : [[0, 0x7a5532], [0.5, 0xa5784a], [1, 0xc59a66]]);
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const pf = (x / S) * planks;
      const pi = Math.floor(pf);
      const pu = pf - pi;
      const t = tones[pi];
      const ring = Math.sin((grain[i] * 18 + pu * 2 + t[1]) * 1.0) * 0.5 + 0.5;
      const knot = knotsW.id[i] > 0.82 ? sstep(0.22, 0.05, knotsW.f1[i]) : 0;
      let v = clamp01(0.25 + ring * 0.3 + (fine[i] - 0.5) * 0.5 - knot * 0.4);
      const k = (v * 255) | 0;
      const gap = pu < 0.02 || pu > 0.98 ? 0.35 : 1;
      const endJ = ((y / S) * 2 + t[2]) % 1 < 0.008 ? 0.5 : 1;
      d[j] = ramp[k * 3] * t[0] * gap * endJ;
      d[j + 1] = ramp[k * 3 + 1] * t[0] * gap * endJ;
      d[j + 2] = ramp[k * 3 + 2] * t[0] * gap * endJ;
      d[j + 3] = 255;
      H[i] = 0.55 + (fine[i] - 0.5) * 0.15 + ring * 0.05 - (gap < 1 ? 0.4 : 0) - (endJ < 1 ? 0.2 : 0);
      R[i] = clamp01((dark ? 0.62 : 0.7) + (fine[i] - 0.5) * 0.15);
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 3, rough: R, aoK: 1.5, ormSize: S / 2, meta: { tile: 1, kind: 'material' } });
}

function* metal(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const kind = key;
  const brushed = yield* fbm(S, { period: 128, periodY: 2, octaves: 2, seed: seed + 1 });
  const macro = yield* fbm(S, { period: 3, octaves: 5, seed: seed + 2 });
  const rustF = yield* fbm(S, { period: 5, octaves: 6, gain: 0.6, seed: seed + 3 });
  const pits = yield* worley(S, { period: 40, seed: seed + 4 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const M = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    let r;
    let g;
    let b;
    if (kind === 'metal') {
      const k = 160 + (brushed[i] - 0.5) * 40 + (macro[i] - 0.5) * 20;
      r = k;
      g = k * 1.01;
      b = k * 1.04;
      R[i] = clamp01(0.32 + (brushed[i] - 0.5) * 0.15 + (macro[i] - 0.5) * 0.15);
      M[i] = 1;
      H[i] = brushed[i] * 0.3;
    } else if (kind === 'metal_rust') {
      const ru = sstep(0.38, 0.62, rustF[i] + (macro[i] - 0.5) * 0.4);
      const pit = pits.f1[i] < 0.18 && pits.id[i] > 0.5 ? 1 : 0;
      const base = [118, 122, 126];
      const rc = [[96, 48, 24], [138, 70, 34], [70, 38, 22]][((rustF[i] * 7) | 0) % 3];
      r = base[0] + (rc[0] - base[0]) * ru;
      g = base[1] + (rc[1] - base[1]) * ru;
      b = base[2] + (rc[2] - base[2]) * ru;
      const k = 0.9 + (white(i, seed) - 0.5) * 0.25 - pit * 0.3;
      r *= k;
      g *= k;
      b *= k;
      R[i] = clamp01(0.45 + ru * 0.45);
      M[i] = 1 - ru;
      H[i] = 0.5 + ru * 0.12 * rustF[i] - pit * 0.2 + white(i, seed + 2) * ru * 0.08;
    } else {
      // painted steel with chips showing primer / rust
      const chip = sstep(0.7, 0.74, rustF[i]);
      const k = 0.97 + (macro[i] - 0.5) * 0.06;
      r = 236 * k;
      g = 236 * k;
      b = 232 * k;
      if (chip > 0) {
        r += (120 - r) * chip;
        g += (70 - g) * chip;
        b += (45 - b) * chip;
      }
      R[i] = clamp01(0.42 + (macro[i] - 0.5) * 0.1 + chip * 0.4);
      M[i] = chip * 0.6;
      H[i] = 0.5 - chip * 0.1;
    }
    d[j] = r;
    d[j + 1] = g;
    d[j + 2] = b;
    d[j + 3] = 255;
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: kind === 'metal_rust' ? 3 : 1.5, rough: R, metal: M, aoK: 1, ormSize: S / 2, meta: { tile: 2, kind: 'material', tintable: kind === 'metal_painted' } });
}

function* corrugated(key, seed) {
  const roof = key === 'roof_metal';
  return yield* painted(seed, texSize(512), (cx, hx, S, rng) => {
    const ribs = roof ? 8 : 16;
    const w = S / ribs;
    const col = roof ? 0x3e6b62 : 0xa9b0b4;
    for (let k = 0; k < ribs; k++) {
      const x = k * w;
      if (roof) {
        // standing seam: flat pans with a raised seam
        cx.fillStyle = css(col);
        cx.fillRect(x, 0, w, S);
        cx.fillStyle = hgrad(cx, x, x + w, [[0, 'rgba(255,255,255,0.0)'], [0.5, 'rgba(255,255,255,0.05)'], [1, 'rgba(0,0,0,0.08)']]);
        cx.fillRect(x, 0, w, S);
        cx.fillStyle = css(shade(col, 1.25));
        cx.fillRect(x + w - 3, 0, 3, S);
        hx.fillStyle = 'rgb(230,230,230)';
        hx.fillRect(x + w - 3, 0, 3, S);
      } else {
        cx.fillStyle = hgrad(cx, x, x + w, [[0, css(shade(col, 0.8))], [0.5, css(shade(col, 1.12))], [1, css(shade(col, 0.8))]]);
        cx.fillRect(x, 0, w + 1, S);
        hx.fillStyle = hgrad(hx, x, x + w, [[0, 'rgb(70,70,70)'], [0.5, 'rgb(190,190,190)'], [1, 'rgb(70,70,70)']]);
        hx.fillRect(x, 0, w + 1, S);
      }
    }
    // rust streaks from fasteners
    for (let k = 0; k < (roof ? 4 : 8); k++) {
      const x = rng.next() * S;
      const y = rng.next() * S;
      const len = rng.range(40, 160);
      wrapDraw(S, x, y + len / 2, len, (px, py) => {
        const g = cx.createLinearGradient(0, py - len / 2, 0, py + len / 2);
        g.addColorStop(0, 'rgba(130,62,28,0.5)');
        g.addColorStop(1, 'rgba(130,62,28,0)');
        cx.fillStyle = g;
        cx.fillRect(px - 3, py - len / 2, 6, len);
      });
    }
  }, { rough: roof ? 0.45 : 0.42, metal: 0.85, normal: roof ? 3 : 6, grime: 0.18, meta: { tile: roof ? 4 : 1.2, tintable: true } });
}

function* roofTile(key, seed) {
  // Japanese kawara: rounded S-tiles in rows (U across the slope, V down the slope)
  return yield* painted(seed, texSize(512), (cx, hx, S, rng) => {
    const cols = 8;
    const rows = 8;
    const w = S / cols;
    const h = S / rows;
    const base = 0x41505c;
    cx.fillStyle = css(shade(base, 0.6));
    cx.fillRect(0, 0, S, S);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * w;
        const y = r * h;
        const k = 0.88 + rng.next() * 0.2;
        cx.fillStyle = hgrad(cx, x, x + w, [[0, css(shade(base, 0.62 * k))], [0.3, css(shade(base, 1.05 * k))], [0.55, css(shade(base, 1.2 * k))], [0.8, css(shade(base, 0.85 * k))], [1, css(shade(base, 0.55 * k))]]);
        cx.fillRect(x, y, w, h);
        // lower edge shadow (overlap) + glazed highlight
        cx.fillStyle = vgrad(cx, y, y + h, [[0, 'rgba(0,0,0,0.0)'], [0.8, 'rgba(0,0,0,0.05)'], [0.94, 'rgba(0,0,0,0.25)'], [1, 'rgba(0,0,0,0.55)']]);
        cx.fillRect(x, y, w, h);
        hx.fillStyle = hgrad(hx, x, x + w, [[0, 'rgb(70,70,70)'], [0.5, 'rgb(200,200,200)'], [1, 'rgb(70,70,70)']]);
        hx.fillRect(x, y, w, h);
        hx.fillStyle = vgrad(hx, y, y + h, [[0, 'rgba(0,0,0,0.25)'], [0.85, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.35)']]);
        hx.fillRect(x, y, w, h);
      }
    }
  }, { rough: 0.32, normal: 7, grime: 0.12, meta: { tile: 2, tintable: false } });
}

function* tiles(key, seed) {
  // glossy white ceramic tiles 10 cm with grout (bathrooms, shop walls, station walls)
  return yield* painted(seed, texSize(512), (cx, hx, S, rng) => {
    const n = 10;
    const w = S / n;
    cx.fillStyle = '#b7b5ae';
    cx.fillRect(0, 0, S, S);
    hx.fillStyle = 'rgb(80,80,80)';
    hx.fillRect(0, 0, S, S);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const k = 0.96 + rng.next() * 0.05;
        cx.fillStyle = css(shade(0xeef1f2, k));
        rrect(cx, c * w + 2, r * w + 2, w - 4, w - 4, 3);
        cx.fill();
        hx.fillStyle = 'rgb(170,170,170)';
        rrect(hx, c * w + 2, r * w + 2, w - 4, w - 4, 4);
        hx.fill();
      }
    }
  }, { rough: 0.12, normal: 4, grime: 0.06, grain: 0.02, roughFromH: -0.4, meta: { tile: 1, tintable: true } });
}

function* shoji(key, seed) {
  // washi paper panels in a wooden kumiko grid (backlit at night via emissive)
  const S = texSize(512);
  const res = yield* painted(seed, S, (cx, hx, s, rng) => {
    const paper = cx.createLinearGradient(0, 0, 0, s);
    paper.addColorStop(0, '#f3eee0');
    paper.addColorStop(1, '#ebe4d2');
    cx.fillStyle = paper;
    cx.fillRect(0, 0, s, s);
    // paper fibres
    cx.strokeStyle = 'rgba(200,190,160,0.25)';
    cx.lineWidth = 0.6;
    for (let k = 0; k < 220; k++) {
      const x = rng.next() * s;
      const y = rng.next() * s;
      const a = rng.next() * 6.28;
      cx.beginPath();
      cx.moveTo(x, y);
      cx.quadraticCurveTo(x + Math.cos(a) * 6, y + Math.sin(a) * 6 + 3, x + Math.cos(a) * 12, y + Math.sin(a) * 12);
      cx.stroke();
    }
    const cols = 4;
    const rows = 6;
    const bar = s * 0.014;
    for (let c = 0; c <= cols; c++) {
      const x = (c * s) / cols;
      cx.fillStyle = '#a98a62';
      cx.fillRect(x - bar / 2, 0, bar, s);
      hx.fillStyle = 'rgb(210,210,210)';
      hx.fillRect(x - bar / 2, 0, bar, s);
    }
    for (let r = 0; r <= rows; r++) {
      const y = (r * s) / rows;
      cx.fillStyle = '#b09068';
      cx.fillRect(0, y - bar / 2, s, bar);
      hx.fillStyle = 'rgb(210,210,210)';
      hx.fillRect(0, y - bar / 2, s, bar);
    }
  }, { rough: 0.9, normal: 3, grime: 0.04, meta: { tile: 1.8, kind: 'material' } });
  // emissive: warm glow through the paper (grid bars dark)
  const e = makeCanvas(S / 2);
  const ex = e.getContext('2d');
  ex.drawImage(res.map, 0, 0, S / 2, S / 2);
  ex.globalCompositeOperation = 'multiply';
  ex.fillStyle = '#ffc883';
  ex.fillRect(0, 0, S / 2, S / 2);
  res.emissiveMap = e;
  return res;
}

const CONTAINER_COLS = [0x2b5f9e, 0xb8352c, 0x2f7d4f, 0xd98c1f, 0x6c6f74, 0x8a3b63];
const CONTAINER_BRANDS = ['MUGEN LINE', 'KAZAMI', 'TSUKUMO', 'AOBA SHIPPING', 'HOSHIZORA', 'SHIRANAMI'];

function* container(key, seed) {
  const idx = Math.max(1, Number(key.split('_')[1]) || 1) - 1;
  const col = CONTAINER_COLS[idx % CONTAINER_COLS.length];
  const brand = CONTAINER_BRANDS[idx % CONTAINER_BRANDS.length];
  // one tile = one 40 ft side: U along the length (12.2 m), V across the height (2.6 m)
  const S = texSize(512);
  return yield* painted(seed, S, function* (cx, hx, s, rng) {
    cx.fillStyle = css(col);
    cx.fillRect(0, 0, s, s);
    // trapezoidal corrugation (vertical): 0.278 m pitch → ~44 per side
    const n = 44;
    const w = s / n;
    for (let k = 0; k < n; k++) {
      if (k % 11 === 10) {
        flush(cx);
        yield;
      }
      const x = k * w;
      cx.fillStyle = hgrad(cx, x, x + w, [[0, css(shade(col, 0.82))], [0.15, css(shade(col, 1.08))], [0.5, css(shade(col, 1.08))], [0.65, css(shade(col, 0.82))], [1, css(shade(col, 0.88))]]);
      cx.fillRect(x, s * 0.04, w + 1, s * 0.92);
      hx.fillStyle = hgrad(hx, x, x + w, [[0, 'rgb(80,80,80)'], [0.15, 'rgb(190,190,190)'], [0.5, 'rgb(190,190,190)'], [0.65, 'rgb(80,80,80)'], [1, 'rgb(80,80,80)']]);
      hx.fillRect(x, s * 0.04, w + 1, s * 0.92);
    }
    // top / bottom rails
    cx.fillStyle = css(shade(col, 0.75));
    cx.fillRect(0, 0, s, s * 0.04);
    cx.fillRect(0, s * 0.96, s, s * 0.04);
    hx.fillStyle = 'rgb(220,220,220)';
    hx.fillRect(0, 0, s, s * 0.04);
    hx.fillRect(0, s * 0.96, s, s * 0.04);
    flush(cx);
    yield;
    // fictional brand + logo + ID code
    cx.fillStyle = 'rgba(245,245,240,0.92)';
    fillTextFit(cx, brand, s * 0.5, s * 0.42, s * 0.62, s * 0.2, { family: '"Arial Black","Helvetica Neue",Arial,' + FONT_SANS, weight: '900', squeeze: 0.5 });
    cx.strokeStyle = 'rgba(245,245,240,0.92)';
    cx.lineWidth = s * 0.012;
    cx.beginPath();
    // infinity-like wave logo
    const lx = s * 0.12;
    const ly = s * 0.42;
    cx.ellipse(lx - s * 0.035, ly, s * 0.035, s * 0.05, 0, 0, 6.283);
    cx.ellipse(lx + s * 0.035, ly, s * 0.035, s * 0.05, 0, 0, 6.283);
    cx.stroke();
    cx.font = '700 ' + Math.round(s * 0.035) + 'px "Arial",' + FONT_SANS;
    cx.textAlign = 'left';
    cx.fillText(brand.slice(0, 3).replace(/\s/g, 'X') + 'U ' + (100000 + rng.int(899999)) + ' ' + rng.int(9), s * 0.78, s * 0.12);
    cx.fillText('45G1', s * 0.78, s * 0.17);
    flush(cx);
    yield;
    // dents + rust at the rails
    for (let k = 0; k < 18; k++) {
      const x = rng.next() * s;
      const g = cx.createLinearGradient(0, s * 0.04, 0, s * 0.3);
      g.addColorStop(0, 'rgba(110,55,25,0.55)');
      g.addColorStop(1, 'rgba(110,55,25,0)');
      cx.fillStyle = g;
      cx.fillRect(x, s * 0.04, rng.range(4, 18), s * 0.26);
    }
  }, { rough: 0.55, metal: 0.4, normal: 5, grime: 0.15, meta: { tileW: 12.2, tileH: 2.6, kind: 'material', brand } });
}

function* roofFlat(key, seed) {
  // flat roof: grey waterproof membrane sheets with seams + scattered gravel ballast
  const S = texSize(512);
  return yield* painted(seed, S, function* (cx, hx, s, rng) {
    cx.fillStyle = '#7a7c7c';
    cx.fillRect(0, 0, s, s);
    for (let k = 0; k < 4; k++) {
      const y = (k * s) / 4;
      cx.fillStyle = 'rgba(40,40,40,0.4)';
      cx.fillRect(0, y, s, 3);
      hx.fillStyle = 'rgb(165,165,165)';
      hx.fillRect(0, y, s, 4);
    }
    const n = Math.round(9000 * (s / 512) * (s / 512));
    for (let k = 0; k < n; k++) {
      const x = rng.next() * s;
      const y = rng.next() * s;
      const r = 0.8 + rng.next() * 1.8;
      const v = 80 + rng.int(90);
      cx.fillStyle = 'rgb(' + v + ',' + (v - 3) + ',' + (v - 8) + ')';
      cx.beginPath();
      cx.arc(x, y, r, 0, 6.283);
      cx.fill();
      hx.fillStyle = 'rgb(200,200,200)';
      hx.beginPath();
      hx.arc(x, y, r, 0, 6.283);
      hx.fill();
      if ((k & 511) === 511) {
        flush(cx);
        flush(hx);
        yield;
      }
    }
  }, { rough: 0.9, normal: 4, grime: 0.2, meta: { tile: 4 } });
}

function* glass(key, seed) {
  // window glass: near-white tint with faint smudges (material is transparent / reflective)
  const S = texSize(256);
  const N = S * S;
  const sm = yield* fbm(S, { period: 4, octaves: 5, seed: seed + 1 });
  const img = newImg(S);
  const d = img.data;
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const k = 0.94 + (sm[i] - 0.5) * 0.06;
    d[j] = 205 * k;
    d[j + 1] = 222 * k;
    d[j + 2] = 228 * k;
    d[j + 3] = 255;
    R[i] = clamp01(0.04 + sstep(0.55, 0.8, sm[i]) * 0.25);
  }
  const H = new Float32Array(N).fill(0.5);
  return yield* surfaceOut({ size: S, img, H, normal: 0, rough: R, ormSize: S / 2, meta: { tile: 2, kind: 'material' } });
}

// ------------------------------------------------------------------------------------------------
// Registry
// ------------------------------------------------------------------------------------------------

const FACADES = { office: [facadeOffice, 4, 0x9d9a93], glass: [facadeGlass, 3, 0x2f4a5e], apartment: [facadeApartment, 4, 0xc8bfae], house: [facadeHouse, 4, 0xd8d0c0], shop: [facadeShop, 4, 0x8a8580], industrial: [facadeIndustrial, 3, 0x9a9e9f], old: [facadeOld, 2, 0x6b5a48] };
// static part of the facade meta (known before the images are generated; the generators return
// the same litRatio / groundFloor in finishFacade)
const FACADE_META = {
  office: (v) => ({ tileW: 4 * [3.2, 3.2, 3.0, 3.2][v - 1], tileH: 4 * [3.8, 3.8, 3.9, 3.8][v - 1], floors: 4, bays: 4, litRatio: 0.6, groundFloor: 'facade_shop_' + (1 + (v % 4)) }),
  glass: () => ({ tileW: 12, tileH: 15.6, floors: 4, bays: 4, litRatio: 0.55, groundFloor: 'facade_shop_4' }),
  apartment: (v) => ({ tileW: 14.4, tileH: 11.8, floors: 4, bays: 4, litRatio: 0.62, groundFloor: v === 4 ? null : 'facade_shop_' + v }),
  house: () => ({ tileW: 7.2, tileH: 5.8, floors: 2, bays: 2, litRatio: 0.55, groundFloor: null }),
  shop: () => ({ tileW: 7.2, tileH: 4.4, floors: 1, bays: 1, litRatio: 0.92, groundFloor: null }),
  industrial: () => ({ tileW: 10, tileH: 8, floors: 2, bays: 2, litRatio: 0.35, groundFloor: null }),
  old: () => ({ tileW: 5.4, tileH: 6, floors: 2, bays: 2, litRatio: 0.6, groundFloor: null }),
};

export const BUILD = {};
for (const fam in FACADES) {
  const [fn, count, base] = FACADES[fam];
  for (let v = 1; v <= count; v++) {
    BUILD['facade_' + fam + '_' + v] = {
      gen: (key, seed) => fn(key, seed, v),
      base,
      maps: 'nrE',
      rough: 0.6,
      meta: Object.assign({ kind: 'facade', family: fam }, FACADE_META[fam](v)),
    };
  }
}
const M = (gen, base, extra) => Object.assign({ gen, base, maps: 'nr', rough: 0.8 }, extra || null);
Object.assign(BUILD, {
  roof_flat: M(roofFlat, 0x77787a, { meta: { tile: 4 } }),
  roof_tile: M(roofTile, 0x3c4853, { rough: 0.35, meta: { tile: 2 } }),
  roof_metal: M(corrugated, 0x3e6b62, { rough: 0.45, metal: 0.85, meta: { tile: 4 } }),
  brick: M(brick, 0x8a4c3a, { meta: { tile: 2.4 } }),
  plaster: M(plaster, 0xe0dacd, { meta: { tile: 3 } }),
  wood: M(wood, 0xa47a4b, { meta: { tile: 1 } }),
  wood_dark: M(wood, 0x3e2b1c, { meta: { tile: 1 } }),
  metal: M(metal, 0xa0a4a9, { rough: 0.35, metal: 1, meta: { tile: 2 } }),
  metal_rust: M(metal, 0x7a5038, { rough: 0.7, metal: 0.5, meta: { tile: 2 } }),
  metal_painted: M(metal, 0xe8e8e4, { rough: 0.45, meta: { tile: 2 } }),
  corrugated: M(corrugated, 0xa9b0b4, { rough: 0.42, metal: 0.85, meta: { tile: 1.2 } }),
  tiles: M(tiles, 0xe8eaea, { rough: 0.15, meta: { tile: 1 } }),
  shoji: M(shoji, 0xeee8d8, { maps: 'nre', rough: 0.9, meta: { tile: 1.8 } }),
  glass: M(glass, 0xcfe0e6, { maps: 'r', rough: 0.05, meta: { tile: 2 } }),
});
for (let k = 1; k <= 6; k++) BUILD['container_' + k] = M(container, CONTAINER_COLS[k - 1], { rough: 0.55, metal: 0.4, meta: { tileW: 12.2, tileH: 2.6, brand: CONTAINER_BRANDS[k - 1] } });
