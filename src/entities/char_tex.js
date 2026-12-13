// MUGEN CITY — per-character texture atlas painter (canvas 2D, deterministic from the appearance).
//
// One atlas per character holds the face (eyes, brows, mouth, beard, make-up, scalp hair), body
// skin, every garment with its print / pattern, shoes, hair strands, hat, the eyelid / mouth
// expression decal cells and the flat colour swatches used by small parts. The layout is shared
// with char_geo.js (REGION / SW + the uv mapping helpers), painting is done in normalized canvas
// coordinates (ctx transform = size) so the same code paints 256 / 512 / 1024 atlases.

import * as THREE from 'three';
import { REGION, SW, wrapU, torsoV, limbV, headU, headV, armS, legS, FACE, HL_KNOTS, HAIRLINES, knotLerp } from './char_geo.js';
import { TOPS, BOTTOMS, SHOES, HAIR_STYLES, paintKey } from './char_data.js';
import { profile } from './char_rig.js';
import { RNG } from '../core/rng.js';
import { manageTexture, restoreTexture } from '../render/tex_core.js';

const PI = Math.PI;
const TAU = PI * 2;

// ------------------------------------------------------------------------------------------------
// Colour helpers
// ------------------------------------------------------------------------------------------------

function rgb(h) {
  return [(h >> 16) & 255, (h >> 8) & 255, h & 255];
}
function fromRgb(r, g, b) {
  const c = (x) => Math.max(0, Math.min(255, Math.round(x)));
  return (c(r) << 16) | (c(g) << 8) | c(b);
}
function css(h, a) {
  const c = rgb(h);
  return a === undefined || a >= 1 ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a.toFixed(3) + ')';
}
function mix(a, b, t) {
  const x = rgb(a);
  const y = rgb(b);
  return fromRgb(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}
/** k > 0 lightens towards white, k < 0 darkens towards black */
function shade(h, k) {
  return k >= 0 ? mix(h, 0xffffff, k) : mix(h, 0x000000, -k);
}
function lum(h) {
  const c = rgb(h);
  return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
}
/** a readable contrasting colour for prints */
function contrast(h, alt) {
  if (alt !== undefined && Math.abs(lum(alt) - lum(h)) > 0.25) return alt;
  return lum(h) > 0.5 ? 0x1a1c22 : 0xf2f2ee;
}

// ------------------------------------------------------------------------------------------------
// Shared pattern tiles (generated once)
// ------------------------------------------------------------------------------------------------

let TILES = null;
function tiles() {
  if (TILES) return TILES;
  const mk = (n, fn) => {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    const img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = fn(x, y);
        const i = (y * n + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, v));
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  };
  const r = new RNG(0x5eed);
  const noise = [];
  for (let i = 0; i < 64 * 64; i++) noise.push(r.next());
  TILES = {
    noise: mk(64, (x, y) => 128 + (noise[y * 64 + x] - 0.5) * 110),
    fine: mk(64, (x, y) => 128 + (noise[((y * 7) % 64) * 64 + ((x * 3) % 64)] - 0.5) * 50),
    twill: mk(8, (x, y) => 128 + ((x + y) % 4 < 2 ? 38 : -30) + (noise[y * 64 + x] - 0.5) * 40),
    knit: mk(8, (x, y) => 128 + (Math.abs((x % 4) - 1.5) < 1 ? 30 : -25) + ((y % 2) ? 8 : -8)),
    weave: mk(8, (x, y) => 128 + (((x >> 2) + (y >> 2)) % 2 ? (x % 4 < 3 ? 40 : -40) : (y % 4 < 3 ? 40 : -40))),
    strand: mk(64, (x, y) => 128 + (noise[(x % 64) * 1 + ((y >> 4) % 4) * 64] - 0.5) * 160 + Math.sin(x * 1.7) * 10),
  };
  return TILES;
}

// ------------------------------------------------------------------------------------------------
// Painter context
// ------------------------------------------------------------------------------------------------

class Painter {
  constructor(g, size, app) {
    this.g = g;
    this.size = size;
    this.px = 1 / size;
    this.app = app;
    this.P = profile(app.gender, app.build, app.age);
    this.rng = new RNG(((app.seed >>> 0) ^ 0x9e3779b9) >>> 0 || 7);
    this.hi = size >= 512;
  }
  fill(c, a) {
    this.g.fillStyle = css(c, a);
  }
  stroke(c, w, a) {
    this.g.strokeStyle = css(c, a);
    this.g.lineWidth = w;
  }
  rect(x, y, w, h, c, a) {
    this.fill(c, a);
    this.g.fillRect(x, y, w, h);
  }
  regionRect(R, c) {
    this.rect(R[0], R[1], R[2], R[3], c);
  }
  clip(R) {
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(R[0], R[1], R[2], R[3]);
    g.clip();
  }
  unclip() {
    this.g.restore();
  }
  /** path through points [[x, y], ...] (canvas coordinates) */
  path(pts, close) {
    const g = this.g;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    if (close) g.closePath();
  }
  poly(pts, c, a) {
    this.path(pts, true);
    this.fill(c, a);
    this.g.fill();
  }
  line(pts, c, w, a) {
    this.path(pts, false);
    this.stroke(c, w, a);
    this.g.lineCap = 'round';
    this.g.lineJoin = 'round';
    this.g.stroke();
  }
  ellipse(x, y, rx, ry, c, a, rot) {
    const g = this.g;
    g.beginPath();
    g.ellipse(x, y, Math.max(1e-5, rx), Math.max(1e-5, ry), rot || 0, 0, TAU);
    this.fill(c, a);
    g.fill();
  }
  /** pattern overlay (tile in pixel space) over a canvas rect */
  overlay(tile, x, y, w, h, alpha, op) {
    const g = this.g;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = op || 'overlay';
    g.globalAlpha = alpha;
    const scale = this.size >= 1024 ? 2 : 1;
    const pat = g.createPattern(tile, 'repeat');
    if (scale !== 1 && pat.setTransform) pat.setTransform(new DOMMatrix().scale(scale));
    g.fillStyle = pat;
    g.fillRect(x * this.size, y * this.size, w * this.size, h * this.size);
    g.restore();
  }
  /** text in pixel space (centred), `h` = cap height in canvas units */
  text(str, x, y, h, c, opts) {
    const g = this.g;
    const o = opts || {};
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    const px = Math.max(4, h * this.size);
    g.font = (o.weight || '900') + ' ' + px.toFixed(1) + 'px ' + (o.font || 'Arial, Helvetica, sans-serif');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.translate(x * this.size, y * this.size);
    if (o.sx) g.scale(o.sx, 1);
    if (o.outline) {
      g.lineWidth = px * 0.18;
      g.strokeStyle = css(o.outline);
      g.lineJoin = 'round';
      g.strokeText(str, 0, 0);
    }
    g.fillStyle = css(c, o.alpha);
    g.fillText(str, 0, 0);
    g.restore();
  }
}

// ------------------------------------------------------------------------------------------------
// Coordinate mappers
// ------------------------------------------------------------------------------------------------

const H = REGION.head;
const T = REGION.torso;
const A = REGION.arms;
const L = REGION.legs;
const SK = REGION.skirt;
const SH = REGION.shoes;
const HR = REGION.hair;
const HT = REGION.hat;

/** face / head: (theta, phi) → canvas */
function F(th, ph) {
  return [H[0] + headU(th) * H[2], H[1] + headV(ph) * H[3]];
}
/** torso: (u, y metres) → canvas */
function TP(u, y) {
  return [T[0] + wrapU(T, u) * T[2], T[1] + torsoV(y) * T[3]];
}
/** arms: (u, s) → canvas */
function AP(u, s) {
  return [A[0] + wrapU(A, u) * A[2], A[1] + limbV(s) * A[3]];
}
/** legs: (u, s) → canvas */
function LP(u, s) {
  return [L[0] + wrapU(L, u) * L[2], L[1] + limbV(s) * L[3]];
}
function RP(R, u, v) {
  return [R[0] + wrapU(R, u) * R[2], R[1] + v * R[3]];
}
/** canvas units per metre on the torso (approx. isotropic) */
const TS = 0.55;

function sample(fn, n) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(fn(i / n));
  return out;
}

/** torso rect between u0..u1 and heights yTop..yBot */
function tRect(p, u0, yTop, u1, yBot, c, a) {
  const a0 = TP(u0, yTop);
  const b0 = TP(u1, yBot);
  p.rect(a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], c, a);
}
/** torso band (all around) */
function tBand(p, yTop, yBot, c, a) {
  tRect(p, 0, yTop, 1, yBot, c, a);
}
/** polygon in torso (u, y) space */
function tPoly(p, pts, c, a) {
  p.poly(pts.map((q) => TP(q[0], q[1])), c, a);
}
function tLine(p, pts, c, w, a) {
  p.line(pts.map((q) => TP(q[0], q[1])), c, w, a);
}
/** circle of radius r metres on the torso */
function tDot(p, u, y, r, c, a) {
  const q = TP(u, y);
  p.ellipse(q[0], q[1], r * TS, r * TS, c, a);
}
/** draws fn(uOffset) at the front (0) — for back drawings call with the two seam copies */
function atBack(fn) {
  fn(0);
  fn(1);
}
function aRect(p, u0, s0, u1, s1, c, a) {
  const a0 = AP(u0, s0);
  const b0 = AP(u1, s1);
  p.rect(a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], c, a);
}
function lRect(p, u0, s0, u1, s1, c, a) {
  const a0 = LP(u0, s0);
  const b0 = LP(u1, s1);
  p.rect(a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], c, a);
}

// ------------------------------------------------------------------------------------------------
// Garment helpers
// ------------------------------------------------------------------------------------------------

const TUCKED = { police: 1, pilot: 1, swat: 1, soldier: 1, clerk: 0, shirt: 0, polo: 0 };
const OPEN_INNER = { cardigan: 1, jacket: 1, bomber: 1, sukajan: 1, leather: 1, happi: 1 };

/** neckline height (m) of a top at torso u (front centre u = 0.5) */
function neckY(top, type, u) {
  const d = u - 0.5;
  const back = Math.abs(d) > 0.25;
  const g = (w) => Math.exp(-(d * d) / (w * w));
  const tri = (w) => Math.max(0, 1 - Math.abs(d) / w);
  switch (top.collar) {
    case 'none':
      return 0;
    case 'tank':
      return back ? 1.43 - 0.05 * Math.exp(-((Math.abs(d) - 0.5) ** 2) / 0.01) : 1.42 - 0.07 * g(0.11);
    case 'v':
      return 1.475 - 0.17 * tri(0.1);
    case 'lapel':
      return 1.49 - 0.27 * tri(0.085);
    case 'kimono':
      return 1.495 - 0.3 * tri(0.1);
    case 'sailor':
      return 1.49 - 0.22 * tri(0.1);
    case 'collar':
      return 1.49 - (type === 'police' || type === 'pilot' ? 0.03 : 0.07) * tri(0.05);
    case 'high':
    case 'stand':
      return 1.52;
    case 'hood':
      return 1.48 - 0.02 * g(0.06);
    default:
      return back ? 1.49 : 1.478 - 0.035 * g(0.075);
  }
}

function garmentPts(top, type, yBot) {
  const pts = [];
  const N = 96;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    pts.push(TP(u, Math.max(yBot + 0.001, neckY(top, type, u) || yBot)));
  }
  pts.push(TP(1, yBot - 0.001));
  pts.push(TP(0, yBot - 0.001));
  return pts;
}

/** fill the torso part of a garment: from the neckline curve down to yBot */
function torsoGarment(p, top, type, yBot, color) {
  p.poly(garmentPts(top, type, yBot), color);
}

/** clip further painting to the torso garment area (pair with p.unclip()) */
function clipGarment(p, top, type, yBot) {
  p.g.save();
  p.path(garmentPts(top, type, yBot), true);
  p.g.clip();
}

/** tank / dress straps over the shoulders */
function straps(p, color, w) {
  for (const u of [0.4, 0.6]) tRect(p, u - w / 2, 1.55, u + w / 2, 1.38, color);
  for (const u of [0.1, 0.9]) tRect(p, u - w / 2, 1.55, u + w / 2, 1.38, color);
}

function buttonsV(p, u, y0, y1, n, c, r) {
  for (let i = 0; i < n; i++) {
    const y = y0 + ((y1 - y0) * i) / Math.max(1, n - 1);
    tDot(p, u, y, r || 0.006, shade(c, -0.35), 0.9);
    tDot(p, u, y, (r || 0.006) * 0.7, c);
  }
}

function placket(p, color, y0, y1) {
  tLine(p, [[0.5, y0], [0.5, y1]], shade(color, -0.25), 0.0025, 0.7);
  buttonsV(p, 0.5, y0 - 0.03, y1 + 0.03, Math.max(2, Math.round((y0 - y1) / 0.075)), shade(color, 0.15), 0.005);
}

/** chest prints for tees (n = print id) */
function teePrint(p, n, color, c2, rng) {
  const ink = contrast(color, c2);
  const cx = 0.5;
  switch (n % 12) {
    case 1: {
      // border stripes
      const sc = c2 !== undefined && Math.abs(lum(c2) - lum(color)) > 0.1 ? c2 : ink;
      for (let y = 1.42; y > 0.86; y -= 0.06) tBand(p, y, y - 0.025, sc, 0.95);
      break;
    }
    case 2: {
      // infinity loop emblem
      const q = TP(cx, 1.3);
      p.g.save();
      p.g.translate(q[0], q[1]);
      p.stroke(ink, 0.006);
      p.g.beginPath();
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * TAU;
        const x = (Math.cos(t) / (1 + Math.sin(t) ** 2)) * 0.045;
        const y = ((Math.sin(t) * Math.cos(t)) / (1 + Math.sin(t) ** 2)) * 0.045;
        if (i === 0) p.g.moveTo(x, y);
        else p.g.lineTo(x, y);
      }
      p.g.stroke();
      p.g.restore();
      break;
    }
    case 3: {
      const q = TP(cx, 1.3);
      p.text('MUGEN', q[0], q[1], 0.03, ink, { sx: 0.95 });
      const q2 = TP(cx, 1.255);
      p.text('CITY', q2[0], q2[1], 0.013, ink, { weight: '700' });
      break;
    }
    case 4: {
      const num = String(1 + rng.int(98)).padStart(2, '0');
      const q = TP(cx, 1.27);
      p.text(num, q[0], q[1], 0.06, ink);
      atBack((o) => {
        const b = TP(o, 1.28);
        p.text(num, b[0], b[1], 0.075, ink);
      });
      break;
    }
    case 5: {
      // star
      const q = TP(cx, 1.3);
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const r = (i % 2 ? 0.018 : 0.045) * 1;
        const a = -PI / 2 + (i * PI) / 5;
        pts.push([q[0] + Math.cos(a) * r, q[1] + Math.sin(a) * r]);
      }
      p.poly(pts, ink);
      break;
    }
    case 6: {
      // waves
      for (let k = 0; k < 3; k++) {
        const pts = sample((t) => TP(0.36 + t * 0.28, 1.33 - k * 0.04 + Math.sin(t * TAU * 2) * 0.012), 24);
        p.line(pts, k === 1 && c2 !== undefined ? c2 : ink, 0.006);
      }
      break;
    }
    case 7: {
      // raglan shoulders
      const sc = c2 !== undefined ? c2 : ink;
      for (const u of [0.25, 0.75]) tPoly(p, [[u - 0.12, 1.55], [u + 0.12, 1.55], [u + 0.05, 1.33], [u - 0.05, 1.33]], sc);
      atBack(() => {});
      break;
    }
    case 8: {
      const q = TP(0.585, 1.35);
      p.rect(q[0] - 0.012, q[1] - 0.012, 0.024, 0.024, c2 !== undefined ? c2 : ink);
      break;
    }
    case 9: {
      const sc = c2 !== undefined ? c2 : ink;
      tPoly(p, [[0.36, 1.42], [0.44, 1.42], [0.66, 0.95], [0.58, 0.95]], sc, 0.95);
      break;
    }
    case 10: {
      const sc = c2 !== undefined ? c2 : ink;
      for (let i = 0; i < 70; i++) tDot(p, rng.next(), 0.95 + rng.next() * 0.48, 0.008, sc, 0.9);
      break;
    }
    case 11: {
      const q = TP(cx, 1.31);
      p.text('No.' + (1 + rng.int(9)), q[0], q[1], 0.022, ink, { weight: '700', font: 'Georgia, serif' });
      break;
    }
    default:
      break;
  }
}

function plaid(p, x, y, w, h, color, c2) {
  const lines = shade(color, -0.35);
  const g = p.g;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  const step = 0.022;
  for (let k = x; k < x + w; k += step) p.rect(k, y, step * 0.35, h, lines, 0.35);
  for (let k = y; k < y + h; k += step) p.rect(x, k, w, step * 0.35, lines, 0.35);
  if (c2 !== undefined) {
    for (let k = x + step * 0.6; k < x + w; k += step * 2) p.rect(k, y, step * 0.12, h, c2, 0.6);
    for (let k = y + step * 0.6; k < y + h; k += step * 2) p.rect(x, k, w, step * 0.12, c2, 0.6);
  }
  g.restore();
}

function stripesV(p, x, y, w, h, c, step, width, a) {
  for (let k = x; k < x + w; k += step) p.rect(k, y, width, h, c, a);
}

function camo(p, x, y, w, h, base, rng) {
  const cols = [shade(base, -0.3), shade(base, 0.18), mix(base, 0x6b5a3a, 0.5), shade(base, -0.5)];
  const g = p.g;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  const n = Math.round(((w * h) / 0.0012) * 1);
  for (let i = 0; i < n; i++) {
    const cx = x + rng.next() * w;
    const cy = y + rng.next() * h;
    const r = 0.006 + rng.next() * 0.014;
    const c = cols[i % 4];
    p.ellipse(cx, cy, r * (1 + rng.next()), r, c, 0.95, rng.next() * PI);
    p.ellipse(cx + r * 0.8, cy + r * 0.3, r * 0.8, r * 0.7, c, 0.95, rng.next() * PI);
  }
  g.restore();
}

/** small repeated yukata motifs over a rect */
function yukataPattern(p, x, y, w, h, base, c2, n, rng) {
  const ink = c2 !== undefined && Math.abs(lum(c2) - lum(base)) > 0.12 ? c2 : contrast(base);
  const g = p.g;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  const step = 0.03;
  for (let yy = y; yy < y + h + step; yy += step) {
    for (let xx = x + (((yy - y) / step) % 2) * step * 0.5; xx < x + w + step; xx += step) {
      switch (n % 4) {
        case 0: {
          // five-petal flowers
          for (let k = 0; k < 5; k++) {
            const a = (k / 5) * TAU;
            p.ellipse(xx + Math.cos(a) * 0.004, yy + Math.sin(a) * 0.004, 0.0035, 0.0035, ink, 0.9);
          }
          p.ellipse(xx, yy, 0.002, 0.002, shade(ink, -0.4), 0.9);
          break;
        }
        case 1: {
          // hemp-leaf star
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * TAU;
            p.line([[xx, yy], [xx + Math.cos(a) * 0.009, yy + Math.sin(a) * 0.009]], ink, 0.0012, 0.85);
          }
          break;
        }
        case 2: {
          // overlapping wave arcs
          for (let r = 0.012; r > 0.002; r -= 0.004) {
            g.beginPath();
            g.arc(xx, yy, r, PI, TAU);
            p.stroke(ink, 0.0012, 0.85);
            g.stroke();
          }
          break;
        }
        default:
          p.rect(xx, y, 0.004, h, ink, 0.6);
          break;
      }
    }
  }
  g.restore();
  void rng;
}

/** three-comma crest (original festival emblem) */
function crest(p, x, y, r, c) {
  p.ellipse(x, y, r, r, c);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    const cx = x + Math.cos(a) * r * 0.38;
    const cy = y + Math.sin(a) * r * 0.38;
    p.ellipse(cx, cy, r * 0.32, r * 0.32, 0xf4f0e6);
    p.ellipse(cx + Math.cos(a + 1.2) * r * 0.12, cy + Math.sin(a + 1.2) * r * 0.12, r * 0.14, r * 0.14, c);
  }
}

// ------------------------------------------------------------------------------------------------
// Body: torso / arms / legs / skirt
// ------------------------------------------------------------------------------------------------

function paintBody(p) {
  const app = p.app;
  const o = app.outfit;
  const P = p.P;
  const rng = p.rng;
  const skin = app.skin;
  const top = TOPS[o.top.type] || TOPS.tshirt;
  const bot = BOTTOMS[o.bottom.type] || BOTTOMS.jeans;
  const shoe = SHOES[o.shoes.type] || SHOES.sneakers;
  const tt = o.top.type;
  const bt = o.bottom.type;
  const tc = o.top.color;
  const t2 = o.top.color2;
  const bc = o.bottom.color;
  const b2 = o.bottom.color2;
  const tights = (bot.skirt || top.dress) && (app.preset === 'business_f' || (app.preset === 'night' && rng.chance(0.5)) || (app.age === 'old' && app.gender === 'f'));
  const legSkin = tights ? mix(skin, 0x1c1c22, app.preset === 'night' ? 0.75 : 0.35) : skin;

  // ---- skin base ------------------------------------------------------------------------------
  p.regionRect(T, skin);
  p.regionRect(A, skin);
  p.regionRect(L, legSkin);
  // shading: neck under the jaw, collarbones, navel, knees / elbows
  {
    const g = p.g;
    const a0 = TP(0, 1.61);
    const a1 = TP(0, 1.5);
    const gr = g.createLinearGradient(0, a0[1], 0, a1[1]);
    gr.addColorStop(0, css(shade(skin, -0.25), 0.5));
    gr.addColorStop(1, css(skin, 0));
    g.fillStyle = gr;
    g.fillRect(T[0], a0[1], T[2], a1[1] - a0[1]);
    tLine(p, [[0.38, 1.44], [0.47, 1.43]], shade(skin, -0.18), 0.003, 0.35);
    tLine(p, [[0.62, 1.44], [0.53, 1.43]], shade(skin, -0.18), 0.003, 0.35);
    tDot(p, 0.5, 1.02, 0.006, shade(skin, -0.35), 0.7);
    if (app.gender === 'm') {
      // pectoral / abdominal hints for bare torsos
      for (const s of [-1, 1]) {
        tLine(p, [[0.5 + s * 0.02, 1.27], [0.5 + s * 0.09, 1.26], [0.5 + s * 0.13, 1.3]], shade(skin, -0.2), 0.004, app.build === 'muscular' ? 0.45 : 0.22);
        tDot(p, 0.5 + s * 0.085, 1.285, 0.005, mix(skin, 0x8a4a3a, 0.4), 0.6);
      }
      if (app.build === 'muscular' || app.build === 'average') {
        tLine(p, [[0.5, 1.24], [0.5, 1.04]], shade(skin, -0.2), 0.003, app.build === 'muscular' ? 0.35 : 0.15);
      }
    } else {
      for (const s of [-1, 1]) tLine(p, [[0.5 + s * 0.015, 1.25], [0.5 + s * 0.07, 1.215], [0.5 + s * 0.12, 1.24]], shade(skin, -0.2), 0.004, 0.25);
    }
    // knees, elbows
    for (const u of [0.5]) {
      const k = LP(u, 1.0);
      p.ellipse(k[0], k[1], 0.02, 0.012, shade(legSkin, -0.12), 0.4);
    }
    const e = AP(0.0, 1.0);
    p.ellipse(e[0] + A[2] * 0.02, e[1], 0.012, 0.01, shade(skin, -0.1), 0.4);
  }

  // ---- bottoms --------------------------------------------------------------------------------
  const waist = bot.waist;
  const lenS = bot.len > 0.05 ? legS(P, bot.len) : -1;
  const paintBottomTorso = () => {
    if (bt === 'bikini') {
      // bikini bottom: front / back triangles + side strings
      tPoly(p, [[0.38, 0.93], [0.62, 0.93], [0.53, 0.8], [0.47, 0.8]], bc);
      tPoly(p, [[0.88, 0.94], [1.0, 0.94], [1.0, 0.8], [0.95, 0.8]], bc);
      tPoly(p, [[0.0, 0.94], [0.12, 0.94], [0.05, 0.8], [0.0, 0.8]], bc);
      tBand(p, 0.935, 0.925, bc);
      return;
    }
    if (top.dress) return;
    tBand(p, waist, 0.79, bc);
    // waistband / belt
    const belt = bt === 'jeans' || bt === 'slacks' || bt === 'chinos' || bt === 'cargo' || bt === 'workpants';
    if (bt === 'sweatpants' || bt === 'trunks' || bt === 'leggings' || bt === 'shorts') tBand(p, waist, waist - 0.035, shade(bc, -0.12));
    else if (belt) {
      const bcol = bt === 'jeans' || bt === 'chinos' ? (rng.chance(0.5) ? 0x3a2414 : 0x15161a) : 0x16161a;
      tBand(p, waist - 0.006, waist - 0.038, bcol);
      const q = TP(0.5, waist - 0.022);
      p.rect(q[0] - 0.009, q[1] - 0.008, 0.018, 0.016, 0xb8b4a8);
      p.rect(q[0] - 0.0055, q[1] - 0.0045, 0.011, 0.009, bcol);
    }
    if (bt === 'jeans' || bt === 'chinos' || bt === 'cargo' || bt === 'shorts' || bt === 'hotpants' || bt === 'slacks' || bt === 'workpants') {
      const ln = shade(bc, bt === 'jeans' ? 0.25 : -0.25);
      // fly + front pockets
      tLine(p, [[0.5, waist - 0.04], [0.5, 0.86], [0.515, 0.85]], ln, 0.0025, 0.8);
      for (const s of [-1, 1]) {
        tLine(p, sample((t) => [0.5 + s * (0.085 + 0.06 * t), waist - 0.04 - 0.07 * Math.sin(t * PI * 0.5)], 8), ln, 0.0025, 0.8);
        // back pockets
        const u0 = s < 0 ? 0.06 : 0.84;
        tPoly(p, [[u0, waist - 0.06], [u0 + 0.1, waist - 0.06], [u0 + 0.095, 0.88], [u0 + 0.05, 0.865], [u0 + 0.005, 0.88]], shade(bc, -0.08));
        tLine(p, [[u0, waist - 0.06], [u0 + 0.1, waist - 0.06], [u0 + 0.095, 0.88], [u0 + 0.05, 0.865], [u0 + 0.005, 0.88], [u0, waist - 0.06]], ln, 0.002, 0.6);
      }
    }
  };
  const paintLegs = () => {
    if (lenS > 0 && !top.dress) {
      const s1 = Math.min(2.12, lenS);
      lRect(p, 0, -0.22, 1, s1, bc);
      if (bt === 'jeans' || bt === 'hotpants') {
        const a0 = LP(0, -0.22);
        const b0 = LP(1, s1);
        p.overlay(tiles().twill, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], 0.28);
        // fading on the thighs / knees
        for (const s of [0.5, 1.05]) {
          const q = LP(0.5, s);
          const g = p.g;
          const gr = g.createRadialGradient(q[0], q[1], 0, q[0], q[1], 0.05);
          gr.addColorStop(0, css(shade(bc, 0.35), 0.35));
          gr.addColorStop(1, css(bc, 0));
          g.fillStyle = gr;
          g.fillRect(q[0] - 0.06, q[1] - 0.06, 0.12, 0.12);
        }
        lRect(p, 0.745, -0.22, 0.755, s1, shade(bc, 0.3), 0.6);
        lRect(p, 0.245, -0.22, 0.255, s1, shade(bc, 0.25), 0.5);
      } else {
        lRect(p, 0.747, -0.22, 0.753, s1, shade(bc, -0.2), 0.6);
      }
      if (bt === 'slacks') lRect(p, 0.497, 0.0, 0.503, s1, shade(bc, 0.18), 0.6);
      if (bt === 'cargo' || bt === 'workpants') {
        const q0 = LP(0.66, 0.45);
        const q1 = LP(0.84, 0.8);
        p.rect(q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1], shade(bc, -0.12));
        p.rect(q0[0], q0[1], q1[0] - q0[0], (q1[1] - q0[1]) * 0.25, shade(bc, -0.2));
        if (bt === 'workpants') lRect(p, 0.38, 0.9, 0.62, 1.15, shade(bc, -0.25), 0.8);
      }
      if ((bt === 'cargo' || bt === 'workpants' || bt === 'chinos') && o.bottom.print === 1 && app.outfit.top.type === 'soldier') {
        const a0 = LP(0, -0.22);
        const b0 = LP(1, s1);
        camo(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], bc, rng);
      }
      if (o.bottom.print === 1 && tt === 'firefighter') {
        lRect(p, 0, 1.55, 1, 1.63, 0xd8d050);
        lRect(p, 0, 1.575, 1, 1.605, 0xc8ccd0);
      }
      if (bt === 'sweatpants' && (tt === 'tracktop' || (o.bottom.print | 0) % 2 === 1)) {
        const sc = b2 !== undefined ? b2 : 0xf2f2f0;
        lRect(p, 0.725, -0.22, 0.737, s1, sc);
        lRect(p, 0.763, -0.22, 0.775, s1, sc);
      }
      if (bt === 'sweatpants') lRect(p, 0, s1 - 0.08, 1, s1, shade(bc, -0.15));
      if (bt === 'trunks') {
        const n = (o.bottom.print | 0) % 3;
        const a0 = LP(0, -0.22);
        const b0 = LP(1, s1);
        if (n === 1) stripesV(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], b2 !== undefined ? b2 : 0xffffff, 0.02, 0.006, 0.9);
        else if (n === 2) {
          for (let i = 0; i < 26; i++) {
            const x = a0[0] + rng.next() * (b0[0] - a0[0]);
            const y = a0[1] + rng.next() * (b0[1] - a0[1]);
            for (let k = 0; k < 5; k++) p.ellipse(x + Math.cos(k * 1.256) * 0.006, y + Math.sin(k * 1.256) * 0.006, 0.005, 0.005, b2 !== undefined ? b2 : 0xffffff, 0.9);
          }
        }
        lRect(p, 0, s1 - 0.04, 1, s1, shade(bc, -0.15));
      }
      if (bt === 'shorts' || bt === 'hotpants') lRect(p, 0, s1 - 0.03, 1, s1, shade(bc, -0.12));
      // hem shadow
      lRect(p, 0, s1 - 0.012, 1, s1, shade(bc, -0.3), 0.6);
    }
    // robe / long dress cover the legs in the robe colour
    if (top.coat && (top.collar === 'kimono') && bt === 'robe') lRect(p, 0, -0.22, 1, 2.12, tc);
    // socks
    if (!shoe.open && !shoe.shaft) {
      const sc = o.shoes.type === 'leather' || o.shoes.type === 'loafers' ? 0x1c1c22 : o.shoes.type === 'pumps' ? legSkin : rng.chance(0.6) ? 0xf0f0ec : rng.chance(0.5) ? 0x1c1c22 : 0x8a8a90;
      const sTop = bot.len > 0.7 ? 1.82 : rng.chance(0.5) ? 1.86 : 1.7;
      if (lenS < sTop || top.dress) lRect(p, 0, sTop, 1, 2.12, sc);
      else lRect(p, 0, Math.max(sTop, lenS), 1, 2.12, sc);
    }
    // boot shafts
    if (shoe.shaft > 0) {
      const sh0 = legS(P, P.hipY - P.ankleY - shoe.shaft);
      const c = o.shoes.color;
      lRect(p, 0, sh0, 1, 2.12, c);
      lRect(p, 0, sh0, 1, sh0 + 0.04, shade(c, -0.25));
      if (o.shoes.type === 'rubberboots') lRect(p, 0.6, sh0, 0.7, 2.12, shade(c, 0.25), 0.5);
      else lRect(p, 0.735, sh0 + 0.05, 0.765, 2.12, shade(c, -0.3), 0.6);
    }
  };

  // ---- tops -----------------------------------------------------------------------------------
  const sleeveS = top.sleeve > 0 ? armS(P, top.sleeve) : -1;
  const hem = top.dress ? 0.79 : Math.max(0.79, top.hem);
  const paintTop = () => {
    if (tt === 'none') return;
    if (tt === 'bikini') {
      for (const s of [-1, 1]) tPoly(p, [[0.5 + s * 0.012, 1.24], [0.5 + s * 0.11, 1.24], [0.5 + s * 0.07, 1.335]], tc);
      tBand(p, 1.245, 1.228, tc);
      for (const s of [-1, 1]) tLine(p, [[0.5 + s * 0.07, 1.33], [0.5 + s * 0.05, 1.48]], tc, 0.003);
      return;
    }
    torsoGarment(p, top, tt, hem, tc);
    if (top.collar === 'tank') straps(p, tc, tt === 'camisole' || tt === 'dress_long' ? 0.012 : 0.05);
    if (tt === 'swimsuit') {
      // high-cut leg openings
      p.poly(sample((t) => TP(t, 0.79 + 0.13 * Math.pow(Math.abs(Math.sin(t * TAU)), 0.8)), 48).concat([TP(1, 0.78), TP(0, 0.78)]), skin);
      if (t2 !== undefined) tBand(p, 1.2, 1.17, t2);
    }
    // sleeves
    if (sleeveS > 0) {
      aRect(p, 0, -0.22, 1, Math.min(2.12, sleeveS), tc);
      aRect(p, 0, sleeveS - 0.015, 1, sleeveS, shade(tc, -0.22), 0.8);
    }
    const g = p.g;
    switch (tt) {
      case 'tshirt':
        teePrint(p, o.top.print | 0, tc, t2, rng);
        if ((o.top.print | 0) % 12 === 11 || (o.top.print | 0) % 12 === 7) {
          aRect(p, 0, sleeveS - 0.06, 1, sleeveS, t2 !== undefined ? t2 : contrast(tc));
        }
        break;
      case 'longsleeve':
        if ((o.top.print | 0) % 3 === 1) {
          for (let y = 1.42; y > 0.9; y -= 0.055) tBand(p, y, y - 0.022, contrast(tc, t2), 0.95);
          for (let s = 0.1; s < sleeveS - 0.1; s += 0.2) aRect(p, 0, s, 1, s + 0.08, contrast(tc, t2), 0.95);
        } else teePrint(p, (o.top.print | 0) % 3 === 2 ? 8 : 0, tc, t2, rng);
        aRect(p, 0, sleeveS - 0.08, 1, sleeveS, shade(tc, -0.1));
        break;
      case 'polo':
        tLine(p, [[0.5, 1.47], [0.5, 1.37]], shade(tc, -0.3), 0.003);
        buttonsV(p, 0.508, 1.45, 1.39, 2, shade(tc, 0.3), 0.004);
        tDot(p, 0.585, 1.34, 0.008, t2 !== undefined ? t2 : contrast(tc));
        break;
      case 'shirt':
      case 'shirt_short': {
        const n = (o.top.print | 0) % 4;
        const a0 = TP(0, 1.6);
        const b0 = TP(1, hem);
        if (n === 1) {
          plaid(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], tc, t2);
          const s0 = AP(0, -0.22);
          const s1 = AP(1, sleeveS);
          plaid(p, s0[0], s0[1], s1[0] - s0[0], s1[1] - s0[1], tc, t2);
        } else if (n === 2) {
          stripesV(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], shade(tc, -0.3), 0.012, 0.0025, 0.6);
          const s0 = AP(0, -0.22);
          const s1 = AP(1, sleeveS);
          stripesV(p, s0[0], s0[1], s1[0] - s0[0], s1[1] - s0[1], shade(tc, -0.3), 0.012, 0.0025, 0.6);
        } else if (n === 3 && tt === 'shirt_short') {
          // resort print: big leaves and blossoms
          const c2 = t2 !== undefined ? t2 : 0xf2f2f0;
          for (let i = 0; i < 26; i++) {
            const u = rng.next();
            const y = hem + rng.next() * (1.5 - hem);
            const q = TP(u, y);
            if (i % 2) p.ellipse(q[0], q[1], 0.018, 0.007, shade(tc, -0.35), 0.9, rng.next() * PI);
            else for (let k = 0; k < 5; k++) p.ellipse(q[0] + Math.cos(k * 1.256) * 0.008, q[1] + Math.sin(k * 1.256) * 0.008, 0.007, 0.007, c2, 0.95);
          }
        }
        placket(p, tc, 1.45, hem + 0.04);
        // breast pocket
        tRect(p, 0.555, 1.36, 0.615, 1.3, shade(tc, -0.06));
        tLine(p, [[0.555, 1.36], [0.615, 1.36]], shade(tc, -0.3), 0.002, 0.7);
        if (sleeveS > 1.5) aRect(p, 0, sleeveS - 0.07, 1, sleeveS, shade(tc, -0.05));
        break;
      }
      case 'hoodie': {
        const pk = shade(tc, -0.12);
        tPoly(p, [[0.4, 1.12], [0.6, 1.12], [0.64, hem + 0.03], [0.36, hem + 0.03]], pk);
        tLine(p, [[0.4, 1.12], [0.6, 1.12], [0.64, hem + 0.03], [0.36, hem + 0.03], [0.4, 1.12]], shade(tc, -0.3), 0.002, 0.7);
        for (const s of [-1, 1]) tLine(p, [[0.5 + s * 0.03, 1.47], [0.5 + s * 0.032, 1.36]], t2 !== undefined && (o.top.print | 0) % 2 ? t2 : 0xf2f2f0, 0.003);
        tBand(p, hem + 0.05, hem, shade(tc, -0.1));
        aRect(p, 0, sleeveS - 0.08, 1, sleeveS, shade(tc, -0.1));
        if ((o.top.print | 0) % 3 === 1) teePrint(p, 3, tc, t2, rng);
        break;
      }
      case 'sweater':
      case 'cardigan': {
        const a0 = TP(0, 1.6);
        const b0 = TP(1, hem);
        clipGarment(p, top, tt, hem);
        p.overlay(tiles().knit, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], 0.22);
        p.unclip();
        const s0 = AP(0, -0.22);
        const s1 = AP(1, sleeveS);
        p.overlay(tiles().knit, s0[0], s0[1], s1[0] - s0[0], s1[1] - s0[1], 0.22);
        tBand(p, hem + 0.05, hem, shade(tc, -0.12));
        aRect(p, 0, sleeveS - 0.09, 1, sleeveS, shade(tc, -0.12));
        if (tt === 'sweater' && (o.top.print | 0) % 4 === 1) {
          // nordic band
          tBand(p, 1.36, 1.3, t2 !== undefined ? t2 : 0xf2f2f0);
          for (let u = 0; u < 1; u += 0.03) tDot(p, u + 0.015, 1.33, 0.008, tc);
        }
        if (tt === 'cardigan') {
          const inner = t2 !== undefined && lum(t2) > 0.55 ? t2 : 0xf2f0ea;
          tPoly(p, [[0.47, 1.47], [0.53, 1.47], [0.505, 1.25], [0.495, 1.25]], inner);
          buttonsV(p, 0.508, 1.22, hem + 0.04, 4, shade(tc, 0.35), 0.005);
          tLine(p, [[0.5, 1.25], [0.5, hem]], shade(tc, -0.3), 0.002, 0.7);
        }
        break;
      }
      case 'jacket':
      case 'bomber':
      case 'sukajan':
      case 'leather': {
        const inner = t2 !== undefined && (tt === 'jacket' || tt === 'leather') ? t2 : (o.top.print | 0) % 2 ? 0xf2f2ee : 0x1c1d22;
        const innerC = tt === 'bomber' || tt === 'sukajan' ? (lum(tc) > 0.4 ? 0x1c1d22 : 0xf2f2ee) : inner;
        tPoly(p, [[0.47, 1.48], [0.53, 1.48], [0.53, hem], [0.47, hem]], innerC);
        if (tt === 'jacket') teePrint(p, 0, innerC, undefined, rng);
        // zip / edges
        tLine(p, [[0.47, 1.47], [0.47, hem]], shade(tc, -0.35), 0.003);
        tLine(p, [[0.53, 1.47], [0.53, hem]], shade(tc, -0.35), 0.003);
        if (tt !== 'jacket') tLine(p, [[0.468, 1.46], [0.468, hem + 0.01]], 0xa8a8a8, 0.0025);
        const rib = tt === 'bomber' || tt === 'sukajan';
        if (rib) {
          const rc = t2 !== undefined && tt === 'bomber' ? t2 : shade(tc, -0.2);
          tBand(p, hem + 0.05, hem, rc);
          aRect(p, 0, sleeveS - 0.1, 1, sleeveS, rc);
          if (tt === 'bomber') {
            tBand(p, hem + 0.036, hem + 0.03, tc);
            tBand(p, hem + 0.02, hem + 0.014, tc);
          }
          // shoulder pocket (bomber) / back emblem (sukajan, bomber print 3 = player)
          if (tt === 'bomber') {
            const q = AP(0.75, 0.25);
            p.rect(q[0] - 0.01, q[1] - 0.008, 0.02, 0.022, shade(tc, -0.15));
          }
          const emblem = tt === 'sukajan' || (o.top.print | 0) === 3;
          if (emblem) {
            const ec = t2 !== undefined ? t2 : 0xe8c040;
            atBack((ob) => {
              const q = TP(ob, 1.26);
              if (tt === 'sukajan') {
                // embroidered phoenix-like swirl
                for (let k = 0; k < 7; k++) {
                  const a = k * 0.9;
                  p.ellipse(q[0] + Math.cos(a) * 0.03 * (1 - k * 0.08), q[1] + Math.sin(a) * 0.035 * (1 - k * 0.08), 0.012, 0.006, ec, 0.95, a);
                }
                p.ellipse(q[0], q[1], 0.012, 0.012, mix(ec, 0xff4040, 0.5));
                const q2 = TP(ob, 1.1);
                for (let k = 0; k < 3; k++) p.line(sample((t) => [q2[0] - 0.05 + t * 0.1, q2[1] + k * 0.012 + Math.sin(t * 9 + k) * 0.006], 12), shade(ec, -0.2), 0.003, 0.9);
              } else {
                p.text('MUGEN', q[0], q[1] - 0.02, 0.034, ec, { sx: 0.95 });
                const q3 = TP(ob, 1.2);
                p.text('∞', q3[0], q3[1], 0.05, ec, { weight: '700' });
              }
            });
          }
        }
        if (tt === 'leather') {
          // diagonal zip + shine
          tLine(p, [[0.55, 1.45], [0.6, 1.2], [0.56, hem + 0.02]], 0xb0b0b4, 0.003);
          const a0 = TP(0, 1.6);
          const b0 = TP(1, hem);
          p.overlay(tiles().fine, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], 0.35, 'soft-light');
          tBand(p, hem + 0.035, hem, shade(tc, -0.15));
        }
        if (tt === 'jacket') {
          for (const s of [-1, 1]) tRect(p, 0.5 + s * 0.085 - 0.03, 1.05, 0.5 + s * 0.085 + 0.03, 1.035, shade(tc, -0.25), 0.8);
          buttonsV(p, 0.535, 1.4, hem + 0.05, 4, shade(tc, -0.2), 0.005);
        }
        break;
      }
      case 'tracktop': {
        const sc = t2 !== undefined ? t2 : 0xf2f2f0;
        tLine(p, [[0.5, 1.52], [0.5, hem]], 0xb8b8bc, 0.003);
        for (const s of [-1, 1]) tRect(p, 0.5 + s * 0.1 - 0.008, 1.45, 0.5 + s * 0.1 + 0.008, hem, sc, 0.95);
        aRect(p, 0.72, -0.22, 0.735, sleeveS, sc);
        aRect(p, 0.765, -0.22, 0.78, sleeveS, sc);
        tBand(p, hem + 0.035, hem, shade(tc, -0.15));
        aRect(p, 0, sleeveS - 0.07, 1, sleeveS, shade(tc, -0.15));
        break;
      }
      case 'blazer':
      case 'suit':
      case 'coat': {
        const shirt = tt === 'suit' ? (rng.chance(0.8) ? 0xf4f4f2 : 0xdbe6f2) : t2 !== undefined && lum(t2) > 0.45 ? t2 : 0xf2f0ea;
        // shirt + tie in the V
        tPoly(p, [[0.43, 1.5], [0.57, 1.5], [0.5, 1.2]], shirt);
        if (tt === 'suit' || (tt === 'coat' && app.gender === 'm' && rng.chance(0.5))) {
          const tie = t2 !== undefined ? t2 : 0x7a2f3a;
          tPoly(p, [[0.492, 1.465], [0.508, 1.465], [0.513, 1.25], [0.5, 1.21], [0.487, 1.25]], tie);
          tPoly(p, [[0.49, 1.48], [0.51, 1.48], [0.507, 1.462], [0.493, 1.462]], shade(tie, -0.15));
          if ((o.top.print | 0) % 3 === 1) for (let y = 1.44; y > 1.24; y -= 0.025) tLine(p, [[0.49, y], [0.51, y - 0.012]], shade(tie, 0.35), 0.002, 0.8);
        }
        // lapels
        for (const s of [-1, 1]) {
          tPoly(p, [[0.5 + s * 0.07, 1.49], [0.5 + s * 0.012, 1.215], [0.5 + s * 0.06, 1.3], [0.5 + s * 0.1, 1.39], [0.5 + s * 0.085, 1.42]], shade(tc, -0.08));
          tLine(p, [[0.5 + s * 0.07, 1.49], [0.5 + s * 0.012, 1.215]], shade(tc, -0.35), 0.002, 0.8);
        }
        if (tt === 'coat') {
          buttonsV(p, 0.465, 1.18, hem + 0.06, 3, shade(tc, -0.3), 0.006);
          buttonsV(p, 0.535, 1.18, hem + 0.06, 3, shade(tc, -0.3), 0.006);
          tBand(p, 1.02, 0.995, shade(tc, -0.12));
        } else {
          buttonsV(p, 0.505, 1.15, 1.06, 2, shade(tc, -0.3), 0.006);
          tLine(p, [[0.5, 1.2], [0.5, hem]], shade(tc, -0.35), 0.002, 0.8);
          for (const s of [-1, 1]) tLine(p, [[0.5 + s * 0.06, 1.0], [0.5 + s * 0.12, 1.0]], shade(tc, -0.3), 0.003, 0.8);
          tLine(p, [[0.565, 1.33], [0.61, 1.33]], shade(tc, -0.3), 0.003, 0.7);
          if (tt === 'suit' && (o.top.print | 0) % 4 === 2) {
            const a0 = TP(0, 1.6);
            const b0 = TP(1, hem);
            stripesV(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], shade(tc, 0.18), 0.014, 0.0015, 0.5);
          }
        }
        aRect(p, 0, sleeveS - 0.06, 1, sleeveS - 0.05, shade(tc, -0.2), 0.6);
        break;
      }
      case 'kimono':
      case 'yukata':
      case 'happi': {
        const a0 = TP(0, 1.6);
        const b0 = TP(1, hem);
        const pat = (o.top.print | 0) % 4;
        if (tt !== 'happi') {
          yukataPattern(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], tc, t2, pat, rng);
          const s0 = AP(0, -0.22);
          const s1 = AP(1, sleeveS);
          yukataPattern(p, s0[0], s0[1], s1[0] - s0[0], s1[1] - s0[1], tc, t2, pat, rng);
        }
        const band = tt === 'happi' ? (t2 !== undefined ? t2 : 0xf2f0ea) : tt === 'kimono' ? shade(tc, -0.25) : shade(tc, -0.15);
        // collar band: wearer's left panel over the right
        const under = tt === 'kimono' ? 0xf2efe6 : skin;
        tPoly(p, [[0.44, 1.5], [0.56, 1.5], [0.5, 1.2]], under);
        tLine(p, [[0.57, 1.5], [0.43, 1.12], [0.4, 0.98]], band, 0.018);
        tLine(p, [[0.43, 1.5], [0.48, 1.3]], band, 0.018);
        atBack((ob) => tRect(p, ob - 0.05, 1.52, ob + 0.05, 1.47, band));
        if (tt === 'happi') {
          tLine(p, [[0.42, 1.12], [0.42, hem]], band, 0.018);
          aRect(p, 0, sleeveS - 0.06, 1, sleeveS, band);
          tBand(p, hem + 0.03, hem, band);
          atBack((ob) => {
            const q = TP(ob, 1.24);
            crest(p, q[0], q[1], 0.05, t2 !== undefined ? t2 : 0xc8202a);
          });
        } else {
          // obi with cord
          const obi = t2 !== undefined && Math.abs(lum(t2) - lum(tc)) > 0.08 ? t2 : shade(tc, -0.4);
          tBand(p, 1.14, 0.98, obi);
          tBand(p, 1.065, 1.055, mix(obi, 0xf2e0a0, 0.6));
          atBack((ob) => tRect(p, ob - 0.09, 1.16, ob + 0.09, 0.96, shade(obi, 0.1)));
        }
        break;
      }
      case 'dress':
      case 'dress_long': {
        const n = (o.top.print | 0) % 4;
        const a0 = TP(0, 1.6);
        const b0 = TP(1, 0.79);
        if (n === 1) for (let i = 0; i < 60; i++) tDot(p, rng.next(), 0.8 + rng.next() * 0.65, 0.007, t2 !== undefined ? t2 : 0xffffff, 0.9);
        else if (n === 2) yukataPattern(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], tc, t2, 0, rng);
        if (n !== 3) tBand(p, 1.05, 1.02, t2 !== undefined ? t2 : shade(tc, -0.25));
        break;
      }
      case 'rashguard': {
        const sc = t2 !== undefined ? t2 : contrast(tc);
        for (const u of [0.25, 0.75]) tRect(p, u - 0.03, 1.4, u + 0.03, hem, sc);
        aRect(p, 0.7, -0.22, 0.8, sleeveS, sc);
        tBand(p, 1.3, 1.28, sc);
        break;
      }
      case 'police': {
        const navy = t2 !== undefined ? t2 : 0x1b2742;
        // vest
        tBand(p, 1.43, 1.0, navy);
        tRect(p, 0.18, 1.43, 0.32, 1.12, tc);
        tRect(p, 0.68, 1.43, 0.82, 1.12, tc);
        const q = TP(0.585, 1.33);
        p.poly([[q[0], q[1] - 0.014], [q[0] + 0.01, q[1] - 0.004], [q[0] + 0.007, q[1] + 0.012], [q[0] - 0.007, q[1] + 0.012], [q[0] - 0.01, q[1] - 0.004]], 0xd8b040);
        const q2 = TP(0.42, 1.33);
        p.text('POLICE', q2[0], q2[1], 0.011, 0xf2f2f0, { weight: '800' });
        atBack((ob) => {
          const b = TP(ob, 1.3);
          p.text('POLICE', b[0], b[1], 0.03, 0xf2f2f0);
        });
        tPoly(p, [[0.492, 1.47], [0.508, 1.47], [0.511, 1.43], [0.489, 1.43]], navy);
        // shoulder patches + epaulettes
        const s0 = AP(0.75, 0.12);
        p.ellipse(s0[0], s0[1] + 0.012, 0.014, 0.016, navy);
        p.ellipse(s0[0], s0[1] + 0.012, 0.009, 0.011, 0xd8b040);
        for (const u of [0.25, 0.75]) tRect(p, u - 0.02, 1.56, u + 0.02, 1.45, navy);
        break;
      }
      case 'swat':
      case 'soldier': {
        if (tt === 'soldier') {
          const a0 = TP(0, 1.6);
          const b0 = TP(1, hem);
          camo(p, a0[0], a0[1], b0[0] - a0[0], b0[1] - a0[1], tc, rng);
          const s0 = AP(0, -0.22);
          const s1 = AP(1, sleeveS);
          camo(p, s0[0], s0[1], s1[0] - s0[0], s1[1] - s0[1], tc, rng);
        }
        const vest = t2 !== undefined ? t2 : shade(tc, -0.2);
        tBand(p, 1.43, 1.0, vest);
        tRect(p, 0.2, 1.43, 0.3, 1.15, tc);
        tRect(p, 0.7, 1.43, 0.8, 1.15, tc);
        for (let y = 1.38; y > 1.02; y -= 0.05) tBand(p, y, y - 0.006, shade(vest, -0.3), 0.7);
        if (tt === 'swat') {
          atBack((ob) => {
            const b = TP(ob, 1.28);
            p.text('SWAT', b[0], b[1], 0.035, 0xc8c8cc);
          });
          const q = TP(0.42, 1.36);
          p.text('SWAT', q[0], q[1], 0.012, 0xc8c8cc);
        } else {
          tRect(p, 0.37, 1.37, 0.46, 1.345, 0xd8d4c0);
        }
        break;
      }
      case 'medic': {
        const gc = t2 !== undefined ? t2 : 0x2fae8a;
        tBand(p, 1.22, 1.19, gc);
        aRect(p, 0, 1.45, 1, 1.52, gc);
        const cross = (x, y, r) => {
          p.rect(x - r, y - r * 0.33, r * 2, r * 0.66, gc);
          p.rect(x - r * 0.33, y - r, r * 0.66, r * 2, gc);
        };
        const q = TP(0.585, 1.33);
        cross(q[0], q[1], 0.012);
        atBack((ob) => {
          const b = TP(ob, 1.3);
          p.ellipse(b[0], b[1], 0.04, 0.04, 0xf4f6f6);
          cross(b[0], b[1], 0.03);
        });
        tLine(p, [[0.5, 1.52], [0.5, hem]], shade(tc, -0.25), 0.0025);
        break;
      }
      case 'firefighter': {
        const rc = t2 !== undefined ? t2 : 0xe8e060;
        const band = (y) => {
          tBand(p, y, y - 0.05, rc);
          tBand(p, y - 0.017, y - 0.033, 0xc8ccd0);
        };
        band(1.2);
        band(hem + 0.07);
        for (const s of [1.25, 1.75]) {
          aRect(p, 0, s, 1, s + 0.1, rc);
          aRect(p, 0, s + 0.035, 1, s + 0.065, 0xc8ccd0);
        }
        atBack((ob) => {
          const b = TP(ob, 1.33);
          p.text('FIRE', b[0], b[1], 0.034, rc);
        });
        tLine(p, [[0.5, 1.52], [0.5, hem]], shade(tc, -0.4), 0.004);
        for (let y = 1.4; y > hem + 0.1; y -= 0.07) tRect(p, 0.49, y, 0.51, y - 0.012, 0x9a9ca0);
        break;
      }
      case 'clerk': {
        const ap = t2 !== undefined ? t2 : 0x2fae63;
        tPoly(p, [[0.36, 1.42], [0.64, 1.42], [0.66, hem], [0.34, hem]], ap);
        atBack((ob) => tRect(p, ob - 0.14, 1.44, ob + 0.14, hem, ap));
        for (const u of [0.25, 0.75]) tRect(p, u - 0.03, 1.5, u + 0.03, hem, ap);
        tBand(p, 1.05, 1.03, 0xf2f2f0, 0.9);
        tRect(p, 0.555, 1.34, 0.615, 1.31, 0xf8f8f6);
        const q = TP(0.42, 1.32);
        for (let k = 0; k < 3; k++) p.rect(q[0] - 0.012 + k * 0.009, q[1] - 0.008, 0.005, 0.016, [0xf2f2f0, 0xffd23f, 0xff3d71][k]);
        break;
      }
      case 'worker': {
        const hv = t2 !== undefined ? t2 : 0xff8a1d;
        tBand(p, 1.43, 1.0, hv);
        tRect(p, 0.2, 1.43, 0.3, 1.15, tc);
        tRect(p, 0.7, 1.43, 0.8, 1.15, tc);
        tBand(p, 1.12, 1.09, 0xd8dce0);
        for (const u of [0.4, 0.6, 0.1, 0.9]) tRect(p, u - 0.012, 1.43, u + 0.012, 1.0, 0xd8dce0);
        tLine(p, [[0.5, 1.47], [0.5, hem]], shade(tc, -0.3), 0.0025);
        break;
      }
      case 'chef':
        buttonsV(p, 0.45, 1.38, 1.12, 4, 0xe8e8e4, 0.006);
        buttonsV(p, 0.55, 1.38, 1.12, 4, 0xe8e8e4, 0.006);
        tLine(p, [[0.42, 1.47], [0.58, 1.12]], shade(tc, -0.15), 0.002, 0.8);
        break;
      case 'pilot': {
        const navy = t2 !== undefined ? t2 : 0x1c2436;
        for (const u of [0.25, 0.75]) {
          tRect(p, u - 0.022, 1.57, u + 0.022, 1.44, navy);
          for (let k = 0; k < 4; k++) tRect(p, u - 0.022, 1.47 - k * 0.018, u + 0.022, 1.462 - k * 0.018, 0xd8b040);
        }
        tPoly(p, [[0.492, 1.465], [0.508, 1.465], [0.513, 1.2], [0.5, 1.17], [0.487, 1.2]], navy);
        const q = TP(0.59, 1.36);
        p.line([[q[0] - 0.02, q[1] - 0.004], [q[0], q[1] + 0.002], [q[0] + 0.02, q[1] - 0.004]], 0xd8b040, 0.004);
        placket(p, tc, 1.17, hem + 0.04);
        break;
      }
      case 'gakuran':
        buttonsV(p, 0.5, 1.43, hem + 0.05, 5, 0xd8b040, 0.007);
        tLine(p, [[0.5, 1.47], [0.5, hem]], shade(tc, 0.12), 0.002, 0.8);
        break;
      case 'sailor': {
        const navy = t2 !== undefined ? t2 : 0x1f2d52;
        atBack((ob) => {
          tRect(p, ob - 0.12, 1.5, ob + 0.12, 1.3, navy);
          tRect(p, ob - 0.11, 1.32, ob + 0.11, 1.315, 0xf4f4f2);
          tRect(p, ob - 0.11, 1.31, ob + 0.11, 1.305, 0xf4f4f2);
        });
        for (const s of [-1, 1]) {
          tPoly(p, [[0.5 + s * 0.11, 1.5], [0.5 + s * 0.18, 1.5], [0.5 + s * 0.01, 1.25], [0.5, 1.26]], navy);
          tLine(p, [[0.5 + s * 0.17, 1.49], [0.5 + s * 0.015, 1.265]], 0xf4f4f2, 0.002);
        }
        // scarf bow
        const q = TP(0.5, 1.27);
        const bow = rng.chance(0.6) ? 0xc8303a : navy;
        p.poly([[q[0], q[1]], [q[0] - 0.025, q[1] - 0.012], [q[0] - 0.025, q[1] + 0.012]], bow);
        p.poly([[q[0], q[1]], [q[0] + 0.025, q[1] - 0.012], [q[0] + 0.025, q[1] + 0.012]], bow);
        p.poly([[q[0] - 0.006, q[1]], [q[0] + 0.006, q[1]], [q[0] + 0.012, q[1] + 0.05], [q[0] - 0.012, q[1] + 0.05]], bow);
        aRect(p, 0, sleeveS - 0.12, 1, sleeveS, navy);
        aRect(p, 0, sleeveS - 0.1, 1, sleeveS - 0.09, 0xf4f4f2);
        break;
      }
      default:
        break;
    }
    // generic hem shadow + side seams
    if (top.collar !== 'none' && !top.dress) tBand(p, hem + 0.01, hem, shade(tc, -0.3), 0.5);
    void g;
  };

  // order: tucked tops go under the trousers
  if (TUCKED[tt]) {
    paintTop();
    paintBottomTorso();
  } else {
    paintBottomTorso();
    paintTop();
  }
  paintLegs();
  // arm-pit / crotch occlusion
  for (const u of [0.25, 0.75]) {
    const q = TP(u, 1.36);
    const g = p.g;
    const gr = g.createRadialGradient(q[0], q[1], 0, q[0], q[1], 0.05);
    gr.addColorStop(0, 'rgba(0,0,0,0.22)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(q[0] - 0.05, q[1] - 0.05, 0.1, 0.1);
  }
  // fabric grain over torso / arms / legs
  p.overlay(tiles().noise, T[0], T[1], T[2], T[3], 0.14);
  p.overlay(tiles().noise, A[0], A[1], A[2], A[3], 0.14);
  p.overlay(tiles().noise, L[0], L[1], L[2], L[3], 0.12);

  // ---- skirt region (coats / dresses / skirts / robes) ------------------------------------------
  let sc = bc;
  let s2 = b2;
  let kind = 'skirt';
  if (top.coat) {
    sc = tc;
    s2 = t2;
    kind = top.dress ? 'dress' : top.collar === 'kimono' ? 'robe' : 'coat';
  }
  p.regionRect(SK, sc);
  if (kind === 'robe') yukataPattern(p, SK[0], SK[1], SK[2], SK[3], sc, s2, (o.top.print | 0) % 4, rng);
  else if (kind === 'dress' && (o.top.print | 0) % 4 === 1) for (let i = 0; i < 40; i++) p.ellipse(SK[0] + rng.next() * SK[2], SK[1] + rng.next() * SK[3], 0.004, 0.003, s2 !== undefined ? s2 : 0xffffff, 0.9);
  else if (kind === 'dress' && (o.top.print | 0) % 4 === 2) yukataPattern(p, SK[0], SK[1], SK[2], SK[3], sc, s2, 0, rng);
  else if (bt === 'pleated' && kind === 'skirt') {
    for (let k = 0; k < 24; k++) p.rect(SK[0] + (k / 24) * SK[2], SK[1], 0.002, SK[3], shade(sc, -0.3), 0.6);
    if (app.preset !== 'student_f' && (o.bottom.print | 0) % 2) plaid(p, SK[0], SK[1], SK[2], SK[3], sc, s2);
  }
  p.rect(SK[0], SK[1] + SK[3] * 0.9, SK[2], SK[3] * 0.1, shade(sc, -0.25));
  p.overlay(tiles().noise, SK[0], SK[1], SK[2], SK[3], 0.12);
}

// ------------------------------------------------------------------------------------------------
// Shoes
// ------------------------------------------------------------------------------------------------

function paintShoes(p) {
  const app = p.app;
  const s = app.outfit.shoes;
  const def = SHOES[s.type] || SHOES.sneakers;
  const c = s.color;
  const c2 = s.color2 !== undefined ? s.color2 : shade(c, -0.3);
  const skin = app.skin;
  const R = SH;
  const at = (u, v) => RP(R, u, v);
  const rr = (u0, v0, u1, v1, col, a) => {
    const q0 = at(u0, v0);
    const q1 = at(u1, v1);
    p.rect(q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1], col, a);
  };
  if (def.open) {
    p.regionRect(R, skin);
    // toenails on the top near the toe
    for (let k = 0; k < 4; k++) {
      const q = at(0.66 + k * 0.05, 0.93);
      p.ellipse(q[0], q[1], 0.004, 0.003, shade(skin, 0.25));
    }
    if (def.open === 1) {
      const sole = def.geta ? 0xc8a070 : c;
      rr(0.1, 0, 0.4, 1, sole);
      if (def.geta) {
        p.line([at(0.75, 0.86), at(0.6, 0.6), at(0.52, 0.42)], c2 !== undefined ? 0xc8202a : 0xc8202a, 0.006);
        p.line([at(0.75, 0.86), at(0.9, 0.6), at(0.98, 0.42)], 0xc8202a, 0.006);
      } else {
        rr(0.45, 0.55, 1, 0.62, c);
        rr(0.45, 0.3, 1, 0.36, c);
        rr(0, 0.3, 0.1, 0.36, c);
        rr(0, 0.55, 0.1, 0.62, c);
      }
    }
    return;
  }
  p.regionRect(R, c);
  const t = s.type;
  const soleC = t === 'sneakers' || t === 'runners' ? (lum(c) < 0.2 && t === 'sneakers' ? 0xf2f2f0 : 0xf4f4f0) : t === 'boots' || t === 'workboots' ? 0x2a2018 : t === 'rubberboots' ? shade(c, -0.3) : 0x141414;
  // sole band around the bottom
  rr(0.08, 0, 0.42, 1, soleC);
  rr(0.08, 0, 0.42, 1, 0x000000, 0.06);
  if (t === 'sneakers' || t === 'runners') {
    // toe cap, heel tab, side panels, laces
    rr(0.42, 0.85, 1, 1, shade(c, -0.06));
    rr(0, 0, 1, 0.07, c2);
    for (const u of [0.5, 0.0]) {
      const q0 = at(u + 0.02, 0.35);
      const q1 = at(u + 0.08, 0.68);
      p.poly([q0, [q1[0], q0[1]], q1, [q0[0] - 0.004, q1[1]]], c2);
    }
    if (t === 'runners') rr(0.42, 0.2, 0.46, 0.8, c2);
    for (let k = 0; k < 5; k++) {
      const v = 0.42 + k * 0.065;
      p.line([at(0.71, v), at(0.79, v + 0.03)], 0xf8f8f6, 0.003);
    }
    rr(0.7, 0.3, 0.8, 0.4, shade(c, -0.4));
  } else if (t === 'leather' || t === 'loafers' || t === 'pumps') {
    const g = p.g;
    const q = at(0.75, 0.7);
    const gr = g.createRadialGradient(q[0], q[1], 0, q[0], q[1], 0.03);
    gr.addColorStop(0, css(shade(c, 0.35), 0.6));
    gr.addColorStop(1, css(c, 0));
    g.fillStyle = gr;
    g.fillRect(R[0], R[1], R[2], R[3]);
    if (t === 'leather') {
      for (let k = 0; k < 4; k++) p.line([at(0.71, 0.45 + k * 0.05), at(0.79, 0.45 + k * 0.05)], shade(c, -0.4), 0.002);
      p.line([at(0.6, 0.82), at(0.9, 0.82)], shade(c, -0.3), 0.002, 0.7);
    } else if (t === 'loafers') rr(0.66, 0.5, 0.84, 0.56, shade(c, -0.3));
    else {
      // pumps: open vamp shows the foot
      const q0 = at(0.62, 0.12);
      const q1 = at(0.88, 0.55);
      p.ellipse((q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2, (q1[0] - q0[0]) / 2, (q1[1] - q0[1]) / 2, skin);
    }
  } else if (t === 'boots' || t === 'workboots') {
    rr(0.42, 0.82, 1, 1, shade(c, -0.15));
    for (let k = 0; k < 6; k++) p.line([at(0.71, 0.1 + k * 0.07), at(0.79, 0.12 + k * 0.07)], t === 'workboots' ? 0xc8a050 : 0x111111, 0.003);
    if (t === 'workboots') rr(0.42, 0.82, 1, 1, 0x6a6a6a, 0.3);
  } else if (t === 'rubberboots') {
    rr(0.55, 0.1, 0.62, 0.9, shade(c, 0.3), 0.5);
  }
  p.overlay(tiles().fine, R[0], R[1], R[2], R[3], 0.15);
}

// ------------------------------------------------------------------------------------------------
// Hair (strand texture for the hair mesh) + hat
// ------------------------------------------------------------------------------------------------

function paintHair(p) {
  const app = p.app;
  const c = app.hair.color;
  const style = app.hair.style;
  const S = HAIR_STYLES[style] || {};
  const R = HR;
  p.regionRect(R, c);
  const rng = new RNG((app.seed ^ 0x1234567) >>> 0 || 3);
  const g = p.g;
  // crown darker, sheen band, lighter ends
  const gr = g.createLinearGradient(0, R[1], 0, R[1] + R[3]);
  gr.addColorStop(0, css(shade(c, -0.3)));
  gr.addColorStop(0.25, css(c));
  gr.addColorStop(0.42, css(shade(c, 0.22)));
  gr.addColorStop(0.55, css(c));
  gr.addColorStop(1, css(shade(c, 0.08)));
  g.fillStyle = gr;
  g.fillRect(R[0], R[1], R[2], R[3]);
  if (S.curly) {
    for (let i = 0; i < 260; i++) {
      const x = R[0] + rng.next() * R[2];
      const y = R[1] + rng.next() * R[3];
      p.ellipse(x, y, 0.004, 0.003, rng.chance(0.5) ? shade(c, -0.35) : shade(c, 0.2), 0.7, rng.next() * PI);
    }
  } else {
    const n = p.hi ? 220 : 110;
    for (let i = 0; i < n; i++) {
      const x = R[0] + rng.next() * R[2];
      const y0 = R[1] + rng.next() * R[3] * 0.4;
      const len = R[3] * (0.3 + rng.next() * 0.6);
      const k = rng.next();
      p.line([[x, y0], [x + (rng.next() - 0.5) * 0.006, y0 + len]], k < 0.5 ? shade(c, -0.35) : shade(c, 0.25), 0.0012 + rng.next() * 0.0012, 0.55);
    }
  }
  // underside / inner lip of the shell (v → 1) in shadow
  {
    const gl = g.createLinearGradient(0, R[1] + R[3] * 0.84, 0, R[1] + R[3] * 0.93);
    gl.addColorStop(0, css(shade(c, -0.45), 0));
    gl.addColorStop(1, css(shade(c, -0.45), 0.85));
    g.fillStyle = gl;
    g.fillRect(R[0], R[1] + R[3] * 0.84, R[2], R[3] * 0.16);
  }
  // parting line for side parts
  if (S.part) {
    const q = RP(R, 0.36, 0.0);
    p.line([q, RP(R, 0.36, 0.35)], shade(c, -0.5), 0.002, 0.6);
  }
}

function paintHat(p) {
  const app = p.app;
  const h = app.outfit.hat;
  const R = HT;
  if (!h) {
    p.regionRect(R, 0x23262e);
    return;
  }
  const c = h.color;
  const c2 = h.color2 !== undefined ? h.color2 : shade(c, -0.25);
  const at = (u, v) => RP(R, u, v);
  const rr = (u0, v0, u1, v1, col, a) => {
    const q0 = at(u0, v0);
    const q1 = at(u1, v1);
    p.rect(q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1], col, a);
  };
  p.regionRect(R, c);
  const g = p.g;
  const t = h.type;
  // top-down shading
  const gr = g.createLinearGradient(0, R[1], 0, R[1] + R[3]);
  gr.addColorStop(0, css(shade(c, 0.12), 0.5));
  gr.addColorStop(1, css(shade(c, -0.25), 0.5));
  g.fillStyle = gr;
  g.fillRect(R[0], R[1], R[2], R[3]);
  switch (t) {
    case 'cap':
    case 'cap_back': {
      for (let k = 0; k < 6; k++) p.line([at(k / 6, 0), at(k / 6, 1)], shade(c, -0.3), 0.0015, 0.6);
      const fu = t === 'cap' ? 0.5 : 0.0;
      const logo = contrast(c, h.color2);
      const draw = (u) => {
        const q = at(u, 0.62);
        const n = app.seed % 3;
        if (n === 0) p.text('M', q[0], q[1], 0.03, logo);
        else if (n === 1) {
          p.ellipse(q[0], q[1], 0.016, 0.012, logo);
          p.ellipse(q[0], q[1], 0.009, 0.006, c);
        } else p.text('∞', q[0], q[1], 0.034, logo, { weight: '700' });
      };
      draw(fu);
      if (fu === 0) draw(1);
      p.ellipse(at(0.5, 0.02)[0], at(0.5, 0.02)[1], 0.006, 0.004, shade(c, -0.2));
      break;
    }
    case 'beanie':
      p.overlay(tiles().knit, R[0], R[1], R[2], R[3], 0.35);
      rr(0, 0.68, 1, 1, shade(c, -0.1));
      for (let k = 0; k < 40; k++) p.line([at(k / 40, 0.68), at(k / 40, 1)], shade(c, -0.3), 0.0012, 0.5);
      break;
    case 'bucket':
      for (let v = 0.3; v < 1; v += 0.12) p.line([at(0, v), at(1, v)], shade(c, -0.25), 0.0012, 0.6);
      break;
    case 'straw':
      p.overlay(tiles().weave, R[0], R[1], R[2], R[3], 0.5);
      rr(0, 0.8, 1, 1, h.color2 !== undefined ? h.color2 : 0x2a2a30);
      break;
    case 'police_cap':
    case 'pilot_cap': {
      rr(0, 0.72, 1, 1, t === 'police_cap' ? 0x15161a : shade(c, -0.3));
      if (t === 'police_cap') for (let k = 0; k < 30; k++) rr(k / 30, 0.8, k / 30 + 1 / 60, 0.9, 0xe8e8e8, 0.7);
      const q = at(0.5, 0.55);
      p.ellipse(q[0], q[1], 0.012, 0.014, 0xd8b040);
      p.ellipse(q[0], q[1], 0.006, 0.007, shade(0xd8b040, -0.3));
      if (t === 'pilot_cap') p.line([at(0.42, 0.66), at(0.5, 0.7), at(0.58, 0.66)], 0xd8b040, 0.004);
      break;
    }
    case 'hardhat': {
      rr(0.48, 0, 0.52, 1, shade(c, 0.2), 0.7);
      const q = at(0.5, 0.65);
      p.ellipse(q[0], q[1], 0.012, 0.01, 0x2f6f3a);
      p.text('+', q[0], q[1], 0.014, 0xffffff);
      break;
    }
    case 'helmet_mil':
      camo(p, R[0], R[1], R[2], R[3], c, p.rng);
      for (let k = 0; k < 12; k++) p.line([at(k / 12, 0.1), at(k / 12 + 0.05, 1)], shade(c, -0.4), 0.0012, 0.5);
      break;
    case 'helmet_swat':
      rr(0, 0.85, 1, 1, shade(c, -0.3));
      break;
    case 'helmet_fire': {
      const q = at(0.5, 0.55);
      p.poly([[q[0], q[1] - 0.02], [q[0] + 0.016, q[1] - 0.008], [q[0] + 0.012, q[1] + 0.016], [q[0] - 0.012, q[1] + 0.016], [q[0] - 0.016, q[1] - 0.008]], 0xd8b040);
      rr(0, 0.78, 1, 0.86, 0xe8e060);
      break;
    }
    case 'helmet_moto': {
      // ellipsoid: front at u = 0 / 1, v = phi / 2.55 → visor band
      const visor = (u0, u1) => {
        const q0 = at(u0, 0.47);
        const q1 = at(u1, 0.76);
        p.rect(q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1], 0x0c0e12);
        const gr2 = g.createLinearGradient(0, q0[1], 0, q1[1]);
        gr2.addColorStop(0, 'rgba(120,140,170,0.55)');
        gr2.addColorStop(0.4, 'rgba(40,50,70,0.2)');
        gr2.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr2;
        g.fillRect(q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1]);
      };
      visor(0, 0.15);
      visor(0.85, 1);
      const st = h.color2 !== undefined ? h.color2 : contrast(c);
      rr(0.47, 0, 0.53, 0.8, st);
      rr(0.0, 0.0, 0.012, 0.47, st);
      rr(0.988, 0.0, 1, 0.47, st);
      rr(0, 0.9, 1, 1, 0x111111);
      break;
    }
    case 'chef':
      for (let k = 0; k < 16; k++) p.line([at(k / 16, 0), at(k / 16, 0.75)], shade(c, -0.12), 0.002, 0.7);
      rr(0, 0.78, 1, 1, shade(c, -0.04));
      break;
    default:
      break;
  }
  void c2;
  p.overlay(tiles().fine, R[0], R[1], R[2], R[3], 0.2);
}

// ------------------------------------------------------------------------------------------------
// Head / face
// ------------------------------------------------------------------------------------------------

function hairlineOf(style) {
  if (HAIRLINES[style]) return HAIRLINES[style];
  if (style === 'afro') return HAIRLINES.curly;
  if (style === 'bun') return HAIRLINES.ponytail;
  return HAIRLINES.short;
}

/** fill the scalp from the crown down to a per-theta phi line */
function scalpFill(p, lineFn, c, a) {
  const pts = [];
  const N = 120;
  for (let i = 0; i <= N; i++) {
    const th = -PI + (i / N) * TAU;
    pts.push(F(th, lineFn(th)));
  }
  pts.push([H[0] + H[2], H[1]]);
  pts.push([H[0], H[1]]);
  p.poly(pts, c, a);
}

const EYE_SHAPES = [
  { hw: 0.155, up: 0.054, lo: 0.036, tilt: 0 },
  { hw: 0.15, up: 0.062, lo: 0.044, tilt: 0.004 },
  { hw: 0.16, up: 0.042, lo: 0.028, tilt: -0.014 },
  { hw: 0.155, up: 0.05, lo: 0.034, tilt: 0.012 },
];

function eyeShape(app) {
  const e = EYE_SHAPES[(app.face.eyes | 0) % 4];
  const k = app.gender === 'f' ? 1.06 : 1;
  return { hw: e.hw * k, up: e.up * k, lo: e.lo * k, tilt: e.tilt };
}

/** upper / lower lid curves for an eye: x ∈ [-1 (inner), 1 (outer)] */
function lidUpper(e, s, x) {
  const w = Math.pow(Math.max(0, 1 - x * x), 0.62) * (1 - 0.12 * x);
  return [s * (FACE.eyeTheta + x * e.hw), FACE.eyePhi - e.up * w + e.tilt * x];
}
function lidLower(e, s, x) {
  const w = Math.pow(Math.max(0, 1 - x * x), 0.8);
  return [s * (FACE.eyeTheta + x * e.hw), FACE.eyePhi + e.lo * w + e.tilt * x];
}

function drawEyeOpen(p, M, s, app) {
  const e = eyeShape(app);
  const g = p.g;
  const N = 16;
  const up = [];
  const lo = [];
  for (let i = 0; i <= N; i++) {
    const x = -1 + (2 * i) / N;
    up.push(M(...lidUpper(e, s, x)));
    lo.push(M(...lidLower(e, s, x)));
  }
  const almond = up.concat(lo.slice().reverse());
  // sclera
  p.poly(almond, 0xf2ede6);
  g.save();
  p.path(almond, true);
  g.clip();
  // iris + pupil
  const ic = app.face.eyeColor !== undefined ? app.face.eyeColor : 0x3a2414;
  const c = M(s * (FACE.eyeTheta - 0.006), FACE.eyePhi - 0.004);
  const ex = M(s * (FACE.eyeTheta - 0.006) + 0.088, FACE.eyePhi - 0.004);
  const ey = M(s * (FACE.eyeTheta - 0.006), FACE.eyePhi - 0.004 + 0.055);
  const rx = Math.abs(ex[0] - c[0]);
  const ry = Math.abs(ey[1] - c[1]);
  p.ellipse(c[0], c[1], rx, ry, shade(ic, -0.45));
  p.ellipse(c[0], c[1], rx * 0.86, ry * 0.86, ic);
  const gr = g.createRadialGradient(c[0], c[1] + ry * 0.3, 0, c[0], c[1], rx);
  gr.addColorStop(0, css(shade(ic, 0.35), 0.8));
  gr.addColorStop(1, css(ic, 0));
  g.fillStyle = gr;
  g.fillRect(c[0] - rx, c[1] - ry, rx * 2, ry * 2);
  p.ellipse(c[0], c[1], rx * 0.42, ry * 0.42, 0x0a0806);
  // lid shadow on the eyeball
  const top = M(s * FACE.eyeTheta, FACE.eyePhi - e.up);
  const gr2 = g.createLinearGradient(0, top[1], 0, top[1] + ry * 1.2);
  gr2.addColorStop(0, 'rgba(60,30,20,0.45)');
  gr2.addColorStop(1, 'rgba(60,30,20,0)');
  g.fillStyle = gr2;
  g.fillRect(c[0] - rx * 3, top[1], rx * 6, ry * 1.2);
  // highlights (same light direction on both eyes)
  p.ellipse(c[0] + rx * 0.35, c[1] - ry * 0.4, rx * 0.26, ry * 0.26, 0xffffff, 0.95);
  p.ellipse(c[0] - rx * 0.3, c[1] + ry * 0.35, rx * 0.11, ry * 0.11, 0xffffff, 0.7);
  g.restore();
  // lash lines
  const lash = app.gender === 'f' ? 0x140c08 : 0x22160f;
  const mk = app.face.makeup || 0;
  p.line(up, lash, 0.0042 + (app.gender === 'f' ? 0.0012 + 0.0016 * mk : 0), 0.95);
  if (app.gender === 'f' && mk > 0.35) {
    const o = up[up.length - 1];
    const w = M(...lidUpper(e, s, 1.22));
    p.line([up[up.length - 3], o, [w[0], w[1] - 0.004]], lash, 0.0035, 0.9);
  }
  p.line(lo.slice(2, N - 1), shade(app.skin, -0.45), 0.0018, 0.55);
  // crease
  const crease = [];
  for (let i = 2; i <= N - 2; i++) {
    const x = -1 + (2 * i) / N;
    const q = lidUpper(e, s, x);
    crease.push(M(q[0], q[1] - 0.03 - 0.008 * (1 - x * x)));
  }
  p.line(crease, shade(app.skin, -0.3), 0.0018, 0.4);
}

/** closed eye: a lash arc low on the lid */
function drawEyeClosed(p, M, s, app) {
  const e = eyeShape(app);
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const x = -1 + i / 6;
    pts.push(M(s * (FACE.eyeTheta + x * e.hw), FACE.eyePhi + 0.012 + 0.018 * (1 - x * x) + e.tilt * x));
  }
  p.line(pts, app.gender === 'f' ? 0x140c08 : 0x2a1a12, 0.0045, 0.9);
  const sh = [];
  for (let i = 0; i <= 12; i++) {
    const x = -1 + i / 6;
    sh.push(M(s * (FACE.eyeTheta + x * e.hw * 0.9), FACE.eyePhi - 0.02 + 0.008 * (1 - x * x)));
  }
  p.line(sh, shade(app.skin, -0.25), 0.0025, 0.4);
}

function lipColor(app) {
  const mk = app.face.makeup || 0;
  const base = mix(app.skin, 0xa8454a, app.gender === 'f' ? 0.28 : 0.2);
  if (app.gender === 'f' && mk > 0.3) {
    const lip = [0xc8303a, 0xd8506a, 0xb84a40, 0xa8384a][(app.seed >>> 3) % 4];
    return mix(base, lip, 0.25 + 0.5 * mk);
  }
  return base;
}

/** mouth variants: 0 neutral, 1 smile, 2 open, 3 grim */
function drawMouth(p, M, app, kind) {
  const lips = [1, 1.25, 0.8][(app.face.lips | 0) % 3] * (app.gender === 'f' ? 1.12 : 0.9);
  const lc = lipColor(app);
  const mp = FACE.mouthPhi;
  const hw = app.gender === 'f' ? 0.25 : 0.27;
  const N = 14;
  const corner = kind === 1 ? -0.035 : kind === 3 ? 0.03 : 0;
  const cy = (x) => mp + corner * x * x;
  const upper = [];
  const mid = [];
  const lower = [];
  for (let i = 0; i <= N; i++) {
    const x = -1 + (2 * i) / N;
    const th = x * hw;
    const w = 1 - x * x;
    const bow = 0.006 * Math.exp(-((Math.abs(x) - 0.22) ** 2) / 0.02);
    const open = kind === 2 ? 0.05 * Math.pow(w, 0.7) : 0;
    upper.push(M(th, cy(x) - (0.024 * lips + bow) * Math.pow(w, 0.6) - open * 0.35));
    mid.push(M(th, cy(x) - open * 0.3));
    lower.push(M(th, cy(x) + 0.034 * lips * Math.pow(w, 0.7) + open * 0.75));
  }
  if (kind === 2) {
    // open mouth: dark interior, teeth, tongue
    const inner = [];
    const innerLo = [];
    for (let i = 1; i < N; i++) {
      const x = -1 + (2 * i) / N;
      const w = 1 - x * x;
      inner.push(M(x * hw * 0.9, cy(x) - 0.012 * Math.pow(w, 0.7)));
      innerLo.push(M(x * hw * 0.9, cy(x) + 0.044 * Math.pow(w, 0.7)));
    }
    p.poly(upper.concat(lower.slice().reverse()), lc);
    const hole = inner.concat(innerLo.slice().reverse());
    p.poly(hole, 0x3a1014);
    const g = p.g;
    g.save();
    p.path(hole, true);
    g.clip();
    const a0 = M(-hw, mp - 0.02);
    const a1 = M(hw, mp - 0.002);
    p.rect(a0[0], a0[1], a1[0] - a0[0], a1[1] - a0[1], 0xf2eee6);
    const t0 = M(0, mp + 0.05);
    p.ellipse(t0[0], t0[1], Math.abs(a1[0] - a0[0]) * 0.3, Math.abs(a1[1] - a0[1]) * 1.1, 0xb04a50);
    g.restore();
    return;
  }
  p.poly(upper.concat(lower.slice().reverse()), lc);
  // upper lip darker, lower lip highlight
  p.poly(upper.concat(mid.slice().reverse()), shade(lc, -0.12));
  const hl = M(0, mp + 0.012 * lips);
  p.ellipse(hl[0], hl[1], 0.006, 0.0018, shade(lc, 0.35), 0.5);
  p.line(mid, shade(lc, -0.55), kind === 3 ? 0.0032 : 0.0026, 0.9);
  if (kind === 1) {
    // smile: teeth hint + dimples
    const tq = M(0, mp - 0.002);
    p.ellipse(tq[0], tq[1] + 0.001, Math.abs(mid[N - 2][0] - mid[2][0]) * 0.38, 0.0022, 0xf4f0e8, 0.9);
    for (const s of [-1, 1]) {
      const d = M(s * (hw + 0.035), mp - 0.035);
      p.line([d, M(s * (hw + 0.045), mp - 0.01)], shade(app.skin, -0.3), 0.002, 0.5);
    }
  }
  if (kind === 3) {
    for (const s of [-1, 1]) p.line([M(s * hw * 1.05, mp + 0.03), M(s * hw * 1.2, mp + 0.07)], shade(app.skin, -0.3), 0.002, 0.45);
  }
}

function drawBrows(p, app) {
  const hc = app.hair.color;
  let bc = lum(hc) > 0.45 ? mix(hc, 0x3a2a20, 0.45) : shade(hc, -0.1);
  if (app.hair.style === 'bald' && app.age === 'old') bc = 0x9a9a9e;
  const st = (app.face.brows | 0) % 4;
  const thick = [0.016, 0.022, 0.03, 0.018][st] * (app.gender === 'f' ? 0.8 : 1.12);
  const arch = [0.035, 0.03, 0.022, 0.055][st];
  for (const s of [-1, 1]) {
    const upE = [];
    const loE = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const th = s * (0.17 + t * 0.43);
      const ph = FACE.browPhi + 0.02 - arch * Math.sin(Math.pow(t, 0.75) * PI) + (t > 0.8 ? (t - 0.8) * 0.12 : 0);
      const w = thick * (1 - 0.65 * t * t) * (t < 0.08 ? 0.6 + t * 5 : 1);
      upE.push(F(th, ph - w * 0.55));
      loE.push(F(th, ph + w * 0.45));
    }
    p.poly(upE.concat(loE.slice().reverse()), bc, 0.92);
    if (p.hi) {
      for (let i = 0; i < 12; i++) {
        const q = loE[i];
        const q2 = upE[Math.min(12, i + 1)];
        p.line([q, q2], shade(bc, -0.2), 0.0012, 0.5);
      }
    }
  }
}

function drawBeard(p, app) {
  const b = app.face.beard;
  if (!b || b === 'none') return;
  const hc = app.age === 'old' ? mix(app.hair.color, 0xb8b8bc, 0.5) : app.hair.color;
  const rng = new RNG((app.seed ^ 0xbeef) >>> 0 || 5);
  const jaw = (th) => {
    const a = Math.abs(th);
    // upper edge of the beard area (cheek line), phi
    return a > 1.15 ? 1.62 + (a - 1.15) * 0.4 : a > 0.45 ? 2.0 - (a - 0.45) * 0.5 : 2.1 + 0.08 * (1 - a / 0.45);
  };
  const regionPts = (lo, hi, fn) => {
    const pts = [];
    for (let i = 0; i <= 30; i++) {
      const th = lo + ((hi - lo) * i) / 30;
      pts.push(F(th, fn(th)));
    }
    for (let i = 30; i >= 0; i--) {
      const th = lo + ((hi - lo) * i) / 30;
      pts.push(F(th, 2.95));
    }
    return pts;
  };
  if (b === 'stubble' || b === 'full') {
    const pts = regionPts(-1.3, 1.3, jaw);
    p.poly(pts, hc, b === 'full' ? 0.92 : 0.16);
    const n = p.hi ? 700 : 300;
    for (let i = 0; i < n; i++) {
      const th = (rng.next() * 2 - 1) * 1.25;
      const ph = jaw(th) + rng.next() * (2.9 - jaw(th));
      const q = F(th, ph);
      p.ellipse(q[0], q[1], 0.0011, 0.0011, hc, b === 'full' ? 0.6 : 0.35);
    }
    // keep the lips clear
    if (b === 'full') drawMouth(p, F, app, 0);
  }
  if (b === 'mustache' || b === 'goatee' || b === 'full') {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const x = -1 + i / 8;
      pts.push(F(x * 0.26, 2.115 - 0.01 * (1 - x * x) + 0.03 * x * x));
    }
    for (let i = 16; i >= 0; i--) {
      const x = -1 + i / 8;
      pts.push(F(x * 0.27, 2.165 + 0.035 * x * x));
    }
    p.poly(pts, hc, 0.95);
  }
  if (b === 'goatee') {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const x = -1 + i / 8;
      pts.push(F(x * 0.2, 2.27 + 0.02 * x * x));
    }
    for (let i = 16; i >= 0; i--) {
      const x = -1 + i / 8;
      pts.push(F(x * 0.16, 2.6 - 0.05 * x * x));
    }
    p.poly(pts, hc, 0.95);
  }
}

function drawMask(p, app) {
  const m = app.outfit.mask;
  if (!m || m.type === 'fox') return false;
  const c = m.color;
  if (m.type === 'surgical') {
    const pts = [];
    for (let i = 0; i <= 30; i++) {
      const th = -1.28 + (2.56 * i) / 30;
      pts.push(F(th, 1.86 + 0.07 * Math.min(1, Math.abs(th) / 0.9) ** 2 + (Math.abs(th) > 1.1 ? 0.06 : 0)));
    }
    for (let i = 30; i >= 0; i--) {
      const th = -1.28 + (2.56 * i) / 30;
      pts.push(F(th, 2.62 - 0.2 * (Math.abs(th) / 1.28) ** 2));
    }
    p.poly(pts, c);
    for (let k = 0; k < 3; k++) p.line(sample((t) => F(-1.0 + 2 * t, 2.08 + k * 0.1), 16), shade(c, -0.15), 0.002, 0.7);
    for (const s of [-1, 1]) p.line([F(s * 1.26, 1.95), F(s * 1.55, 1.75)], shade(c, -0.1), 0.003);
    return true;
  }
  if (m.type === 'bandana') {
    const pts = [F(-1.45, 1.88), F(1.45, 1.88)];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const th = 1.45 - 2.9 * t;
      pts.push(F(th, 2.5 + 0.45 * (1 - Math.abs(th) / 1.45)));
    }
    p.poly(pts, c);
    const rng = new RNG(app.seed ^ 77);
    for (let i = 0; i < 40; i++) {
      const q = F((rng.next() * 2 - 1) * 1.2, 1.95 + rng.next() * 0.7);
      p.ellipse(q[0], q[1], 0.004, 0.0025, contrast(c), 0.8, rng.next() * PI);
    }
    return true;
  }
  if (m.type === 'balaclava') {
    p.regionRect(H, c);
    const pts = [];
    for (let i = 0; i <= 20; i++) {
      const th = -0.78 + (1.56 * i) / 20;
      pts.push(F(th, 1.44 + 0.03 * (th / 0.78) ** 4));
    }
    for (let i = 20; i >= 0; i--) {
      const th = -0.78 + (1.56 * i) / 20;
      pts.push(F(th, 1.74 - 0.03 * (th / 0.78) ** 4));
    }
    p.poly(pts, app.skin);
    p.overlay(tiles().knit, H[0], H[1], H[2], H[3], 0.25);
    return true;
  }
  return false;
}

function paintHead(p) {
  const app = p.app;
  const skin = app.skin;
  const face = app.face || {};
  const g = p.g;
  const rng = new RNG((app.seed ^ 0xface) >>> 0 || 9);
  const style = app.hair.style;
  const hc = app.hair.color;
  const old = app.age === 'old';

  // ---- base skin ------------------------------------------------------------------------------
  p.regionRect(H, skin);
  // subtle warm centre, cooler / darker edges and under the jaw
  {
    const c = F(0, 1.8);
    const gr = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], 0.32);
    gr.addColorStop(0, css(mix(skin, 0xff9070, 0.06), 0.6));
    gr.addColorStop(1, css(shade(skin, -0.1), 0.6));
    g.fillStyle = gr;
    g.fillRect(H[0], H[1], H[2], H[3]);
    const j0 = F(0, 2.5);
    const gr2 = g.createLinearGradient(0, j0[1], 0, H[1] + H[3]);
    gr2.addColorStop(0, css(shade(skin, -0.2), 0));
    gr2.addColorStop(1, css(shade(skin, -0.22), 0.7));
    g.fillStyle = gr2;
    g.fillRect(H[0], j0[1], H[2], H[1] + H[3] - j0[1]);
  }
  // cheeks / blush
  const blush = (face.blush || 0) * 0.12 + (app.gender === 'f' ? 0.06 + 0.12 * (face.makeup || 0) : 0.03);
  for (const s of [-1, 1]) {
    const c = F(s * 0.62, 1.88);
    const gr = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], 0.045);
    gr.addColorStop(0, css(0xe0606a, blush));
    gr.addColorStop(1, css(0xe0606a, 0));
    g.fillStyle = gr;
    g.fillRect(c[0] - 0.05, c[1] - 0.05, 0.1, 0.1);
  }
  // nose: bridge highlight, side shading, nostrils, under-nose shadow
  {
    const top = F(0, 1.62);
    const tip = F(0, 2.0);
    const gr = g.createLinearGradient(top[0] - 0.02, 0, top[0] + 0.02, 0);
    gr.addColorStop(0, css(shade(skin, -0.2), 0));
    gr.addColorStop(0.25, css(shade(skin, -0.2), 0.25));
    gr.addColorStop(0.5, css(shade(skin, 0.15), 0.3));
    gr.addColorStop(0.75, css(shade(skin, -0.2), 0.25));
    gr.addColorStop(1, css(shade(skin, -0.2), 0));
    g.fillStyle = gr;
    g.fillRect(top[0] - 0.02, top[1], 0.04, tip[1] - top[1]);
    for (const s of [-1, 1]) {
      const n = F(s * 0.07, 2.025);
      p.ellipse(n[0], n[1], 0.006, 0.0026, shade(skin, -0.6), 0.8);
      p.line([F(s * 0.11, 1.95), F(s * 0.13, 2.02), F(s * 0.09, 2.05)], shade(skin, -0.3), 0.0026, 0.6);
    }
    // side shade (key light from the upper left of the viewer)
    const sd = F(-0.1, 1.85);
    p.ellipse(sd[0], sd[1], 0.007, 0.03, shade(skin, -0.25), 0.25);
    p.ellipse(tip[0], tip[1] + 0.007, 0.016, 0.0042, shade(skin, -0.35), 0.5);
    p.ellipse(tip[0], tip[1] - 0.008, 0.008, 0.006, shade(skin, 0.2), 0.3);
  }
  // eye sockets
  for (const s of [-1, 1]) {
    const c = F(s * FACE.eyeTheta, FACE.eyePhi - 0.02);
    const gr = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], 0.035);
    gr.addColorStop(0, css(mix(shade(skin, -0.25), 0x6a4060, 0.15), 0.3));
    gr.addColorStop(1, css(skin, 0));
    g.fillStyle = gr;
    g.fillRect(c[0] - 0.04, c[1] - 0.04, 0.08, 0.08);
  }
  // chin / jaw definition
  p.line(sample((t) => F(-1.0 + 2 * t, 2.62 - 0.12 * (1 - 4 * (t - 0.5) ** 2) * 0), 20), shade(skin, -0.2), 0.004, 0.2);
  // ears: inner shading
  for (const s of [-1, 1]) {
    const c = F(s * 1.6, 1.7);
    p.ellipse(c[0], c[1], 0.012, 0.022, shade(skin, -0.25), 0.35);
  }
  // age
  if (old) {
    const wc = shade(skin, -0.3);
    for (let k = 0; k < 3; k++) p.line(sample((t) => F(-0.5 + t, 1.12 + k * 0.07 + 0.015 * Math.sin(t * PI * 2)), 12), wc, 0.0022, 0.35);
    for (const s of [-1, 1]) {
      p.line([F(s * 0.15, 2.03), F(s * 0.27, 2.17), F(s * 0.31, 2.3)], wc, 0.003, 0.4);
      for (let k = -1; k <= 1; k++) p.line([F(s * 0.6, FACE.eyePhi + k * 0.03), F(s * 0.72, FACE.eyePhi + k * 0.05)], wc, 0.0018, 0.35);
      p.line(sample((t) => F(s * (0.3 + t * 0.2), 1.72 + 0.02 * Math.sin(t * PI)), 8), wc, 0.002, 0.35);
    }
    for (let i = 0; i < 6; i++) {
      const q = F((rng.next() * 2 - 1) * 1.1, 1.1 + rng.next() * 0.9);
      p.ellipse(q[0], q[1], 0.003, 0.0025, shade(skin, -0.2), 0.4);
    }
  }
  if (face.freckles) {
    for (let i = 0; i < 50; i++) {
      const q = F((rng.next() * 2 - 1) * 0.8, 1.72 + rng.next() * 0.3);
      p.ellipse(q[0], q[1], 0.0014, 0.0012, mix(skin, 0x7a4020, 0.5), 0.6);
    }
  }
  if (face.mole >= 0) {
    const spots = [[0.35, 2.15], [-0.5, 1.95], [0.22, 2.35], [-0.28, 1.7]];
    const sp = spots[face.mole % 4];
    const q = F(sp[0], sp[1]);
    p.ellipse(q[0], q[1], 0.0018, 0.0016, 0x3a2418, 0.85);
  }
  // make-up: eyeshadow
  if (app.gender === 'f' && (face.makeup || 0) > 0.25) {
    const es = [0xa07890, 0xb08868, 0x8a7a9a, 0xc89080][(app.seed >>> 5) % 4];
    for (const s of [-1, 1]) {
      const c = F(s * (FACE.eyeTheta + 0.02), FACE.eyePhi - 0.06);
      p.ellipse(c[0], c[1], 0.028, 0.008, es, 0.25 * face.makeup);
    }
  }

  // ---- scalp hair -----------------------------------------------------------------------------
  const hl = hairlineOf(style);
  const lineFn = (th) => knotLerp(HL_KNOTS, hl, Math.abs(th));
  if (style === 'bald') {
    if (old) {
      scalpFill(p, (th) => (Math.abs(th) > 1.2 ? lineFn(th) : 0), hc, 0);
      // horseshoe fringe
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const th = 1.2 + ((2 * PI - 2.4) * i) / 40;
        pts.push(F(th > PI ? th - TAU : th, 1.25));
      }
      const ring = [];
      for (let i = 0; i <= 40; i++) {
        const th = 1.2 + ((2 * PI - 2.4) * i) / 40;
        const t2 = th > PI ? th - TAU : th;
        ring.push([t2, lineFn(t2)]);
      }
      // draw as two halves (theta wraps at the back)
      for (const side of [1, -1]) {
        const ptsH = [];
        for (let i = 0; i <= 20; i++) {
          const th = side * (1.2 + ((PI - 1.2) * i) / 20);
          ptsH.push(F(th, 1.28));
        }
        for (let i = 20; i >= 0; i--) {
          const th = side * (1.2 + ((PI - 1.2) * i) / 20);
          ptsH.push(F(th, lineFn(th)));
        }
        p.poly(ptsH, hc, 0.85);
      }
      void pts;
      void ring;
    }
    // scalp shine
    const c = F(0.2, 0.6);
    const gr = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], 0.08);
    gr.addColorStop(0, css(shade(skin, 0.3), 0.35));
    gr.addColorStop(1, css(skin, 0));
    g.fillStyle = gr;
    g.fillRect(H[0], H[1], H[2], 0.1);
  } else if (style === 'buzz') {
    scalpFill(p, lineFn, hc, 0.55);
    for (let i = 0; i < (p.hi ? 900 : 400); i++) {
      const th = (rng.next() * 2 - 1) * PI;
      const ph = rng.next() * lineFn(th);
      const q = F(th, ph);
      p.ellipse(q[0], q[1], 0.0012, 0.0012, hc, 0.5);
    }
  } else if (style === 'mohawk') {
    scalpFill(p, lineFn, hc, 0.3);
    scalpFill(p, (th) => (Math.abs(th) < 0.3 ? 1.0 : Math.abs(th) > PI - 0.3 ? 1.9 : 0.3), hc, 0.95);
  } else {
    scalpFill(p, lineFn, hc, 1);
    // soft hairline: short strokes pointing down along the edge
    const n = p.hi ? 260 : 120;
    for (let i = 0; i < n; i++) {
      const th = (rng.next() * 2 - 1) * PI;
      const ph = lineFn(th);
      const a = F(th, ph - 0.06);
      const b = F(th + (rng.next() - 0.5) * 0.04, ph + 0.01 + rng.next() * 0.03);
      p.line([a, b], hc, 0.0016, 0.5);
    }
    // strand texture on the scalp
    p.g.save();
    scalpFill(p, lineFn, hc, 0);
    p.g.clip();
    for (let i = 0; i < (p.hi ? 260 : 120); i++) {
      const th = (rng.next() * 2 - 1) * PI;
      const ph = rng.next() * lineFn(th);
      p.line([F(th, ph), F(th + (rng.next() - 0.5) * 0.05, ph + 0.15)], rng.chance(0.5) ? shade(hc, 0.25) : shade(hc, -0.3), 0.0014, 0.4);
    }
    p.g.restore();
  }

  drawBrows(p, app);
  drawBeard(p, app);
  const masked = drawMask(p, app);
  const mouthCovered = masked;
  p.overlay(tiles().fine, H[0], H[1], H[2], H[3], 0.08, 'soft-light');

  // ---- copy the base face into the lid / mouth decal cells --------------------------------------
  const sz = p.size;
  const lidR = REGION.lids;
  const lp0 = FACE.eyePhi - 0.15;
  const lp1 = FACE.eyePhi + 0.075;
  const et = FACE.eyeTheta;
  const cellMapLid = (s) => {
    // cell (cu0..cu1) ↔ theta (s * et - 0.21 .. s * et + 0.21) — for s = -1 the cell is mirrored
    const cu0 = s > 0 ? 0.52 : 0.02;
    const cu1 = s > 0 ? 0.98 : 0.48;
    const th0 = s * et - 0.21;
    const th1 = s * et + 0.21;
    return (th, ph) => {
      const u = cu0 + ((th - th0) / (th1 - th0)) * (cu1 - cu0);
      const v = 0.06 + ((ph - lp0) / (lp1 - lp0)) * 0.88;
      return [lidR[0] + u * lidR[2], lidR[1] + v * lidR[3]];
    };
  };
  const copyTo = (th0, th1, ph0, ph1, dx, dy, dw, dh) => {
    const a = F(th0, ph0);
    const b = F(th1, ph1);
    // pad the source to the cell margins (cells are 0.06 / 0.94 of their box)
    g.drawImage(g.canvas, a[0] * sz, a[1] * sz, (b[0] - a[0]) * sz, (b[1] - a[1]) * sz, dx, dy, dw, dh);
  };
  p.regionRect(lidR, skin);
  for (const s of [1, -1]) {
    const M = cellMapLid(s);
    const q0 = M(s * et - 0.21, lp0);
    const q1 = M(s * et + 0.21, lp1);
    copyTo(s * et - 0.21, s * et + 0.21, lp0, lp1, q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1]);
  }
  const DR = REGION.decal;
  const mp = FACE.mouthPhi;
  const cellMapMouth = (k) => (th, ph) => {
    const u = 0.04 + ((th + 0.55) / 1.1) * 0.92;
    const v = k / 3 + 0.03 + ((ph - (mp - 0.17)) / 0.32) * (1 / 3 - 0.06);
    return [DR[0] + u * DR[2], DR[1] + v * DR[3]];
  };
  p.regionRect(DR, skin);
  for (let k = 0; k < 3; k++) {
    const M = cellMapMouth(k);
    const q0 = M(-0.55, mp - 0.17);
    const q1 = M(0.55, mp + 0.15);
    copyTo(-0.55, 0.55, mp - 0.17, mp + 0.15, q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1]);
  }

  // ---- features on the face + decal variants -------------------------------------------------
  const eyesHidden = false;
  if (!eyesHidden) {
    for (const s of [-1, 1]) {
      drawEyeOpen(p, F, s, app);
      drawEyeClosed(p, cellMapLid(s), s, app);
    }
  }
  if (!mouthCovered) {
    drawMouth(p, F, app, 0);
    drawMouth(p, cellMapMouth(0), app, 1);
    drawMouth(p, cellMapMouth(1), app, 2);
    drawMouth(p, cellMapMouth(2), app, 3);
  }
}

// ------------------------------------------------------------------------------------------------
// Swatches + misc
// ------------------------------------------------------------------------------------------------

function paintSwatches(p) {
  const app = p.app;
  const o = app.outfit;
  const R = REGION.sw;
  const cw = R[2] / 2;
  const ch = R[3] / 12;
  const set = (sw, c) => {
    const col = sw % 2;
    const row = (sw / 2) | 0;
    p.rect(R[0] + col * cw, R[1] + row * ch, cw, ch, c);
  };
  const top = TOPS[o.top.type] || TOPS.tshirt;
  const tc = o.top.color;
  const gl = o.glasses;
  set(SW.hat, o.hat ? o.hat.color : 0x23262e);
  set(SW.hat2, o.hat ? (o.hat.type === 'cap' || o.hat.type === 'cap_back' ? (o.hat.color2 !== undefined ? o.hat.color2 : shade(o.hat.color, -0.15)) : o.hat.color) : 0x23262e);
  set(SW.frame, gl ? gl.color : 0x15161a);
  set(SW.lens, gl ? (gl.type === 'goggles' ? 0x3a3020 : gl.type === 'sunglasses' ? 0x0e1014 : 0x9aa8b8) : 0x0e1014);
  set(SW.bag, o.bag ? o.bag.color : 0x2a2d34);
  set(SW.bag2, o.bag ? shade(o.bag.color, -0.25) : 0x1c1d22);
  set(SW.phones, o.headphones ? o.headphones.color : 0x1c1c1f);
  set(SW.metal, 0x9a9ca0);
  set(SW.skin, app.skin);
  set(SW.hair, app.hair.color);
  set(SW.top, tc);
  set(SW.top2, o.top.color2 !== undefined ? o.top.color2 : shade(tc, -0.2));
  set(SW.bottom, o.bottom.color);
  set(SW.shoe, o.shoes.color);
  set(SW.sole, o.shoes.type === 'geta' ? 0xc8a070 : 0x1a1a1a);
  set(SW.black, 0x16161a);
  set(SW.white, 0xf2f2f0);
  set(SW.gloves, o.gloves ? o.gloves.color : 0x1c1c1f);
  set(SW.belt, 0x2a2018);
  set(SW.mask, o.mask ? o.mask.color : 0xf2f2f0);
  let collar = tc;
  if (o.top.type === 'pilot' || o.top.type === 'police') collar = tc;
  if (top.collar === 'lapel') collar = shade(tc, -0.05);
  set(SW.collar, collar);
  set(SW.hood, shade(tc, -0.06));
  set(SW.wood, 0xc8a070);
  set(SW.hand, o.gloves ? o.gloves.color : app.skin);
}

function paintMisc(p) {
  const R = REGION.misc;
  const at = (u, v) => RP(R, u, v);
  p.regionRect(R, 0xf6f2ea);
  // fox mask: ears, eye markings, nose, whiskers
  const red = 0xc8202a;
  p.poly([at(0, 0), at(0.28, 0), at(0, 0.3)], red);
  p.poly([at(1, 0), at(0.72, 0), at(1, 0.3)], red);
  for (const s of [-1, 1]) {
    const c = at(0.5 + s * 0.2, 0.45);
    p.poly([[c[0] - s * 0.012, c[1] + 0.004], [c[0] + s * 0.014, c[1] - 0.008], [c[0] + s * 0.012, c[1] + 0.002]], 0x111111);
    p.line([at(0.5 + s * 0.08, 0.3), at(0.5 + s * 0.3, 0.38)], red, 0.004);
    p.line([at(0.5 + s * 0.12, 0.72), at(0.5 + s * 0.4, 0.68)], red, 0.0025);
  }
  const n = at(0.5, 0.78);
  p.ellipse(n[0], n[1], 0.006, 0.004, 0x111111);
  p.line([at(0.45, 0.88), at(0.5, 0.9), at(0.55, 0.88)], red, 0.003);
  p.line([at(0.5, 0.15), at(0.5, 0.3)], red, 0.004);
}

// ------------------------------------------------------------------------------------------------
// Public API
// ------------------------------------------------------------------------------------------------

/**
 * paintAtlas(appearance, size, canvas?) → canvas — paints the full atlas (sync). `size` 256 / 512 /
 * 1024.
 */
export function paintAtlas(app, size, canvas) {
  const cv = canvas || document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.setTransform(size, 0, 0, size, 0, 0);
  g.imageSmoothingEnabled = true;
  const p = new Painter(g, size, app);
  p.rect(0, 0, 1, 1, shade(app.skin, -0.1));
  paintHead(p);
  paintBody(p);
  paintShoes(p);
  paintHair(p);
  paintHat(p);
  paintSwatches(p);
  paintMisc(p);
  g.setTransform(1, 0, 0, 1, 0, 0);
  // seam gutters: the wrapped regions sample u ∈ [ins, 1 - ins] (wrapU); repeat their outermost
  // painted columns into the gutters so mip levels see the garment, not the neighbouring region
  g.imageSmoothingEnabled = false;
  const k = Math.ceil(0.006 * size) + 1;
  for (const R of [T, A, L, SK, HR, HT]) {
    const x0 = Math.round(R[0] * size);
    const x1 = Math.round((R[0] + R[2]) * size);
    const y0 = Math.round(R[1] * size);
    const h = Math.round(R[3] * size);
    g.drawImage(cv, x0 + k, y0, 1, h, x0, y0, k, h);
    g.drawImage(cv, x1 - k - 1, y0, 1, h, x1 - k, y0, k, h);
  }
  g.imageSmoothingEnabled = true;
  return cv;
}

const cache = new Map();
let idle = [];
const IDLE_KEEP = 6;
let painted = 0;
let paintMs = 0;

/**
 * acquireAtlas(app, size) → {key, texture, canvas, refs, material?} (cached by the painted
 * content; pair with releaseAtlas). The texture is an sRGB CanvasTexture with mipmaps.
 */
export function acquireAtlas(app, size) {
  const key = paintKey(app, size);
  let e = cache.get(key);
  if (!e) {
    const t0 = performance.now();
    const canvas = paintAtlas(app, size);
    paintMs += performance.now() - t0;
    painted++;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.name = 'character-atlas';
    // painted once: the canvas is dropped after the upload (`texture.image` is then a 4 × 4
    // stand-in) and repainted from the appearance when the GPU copy is lost or `entry.canvas` is read
    let snap = app;
    try {
      snap = JSON.parse(JSON.stringify(app));
    } catch (_) {
      snap = app;
    }
    manageTexture(texture, { regen: (t) => restoreTexture(t, paintAtlas(snap, size)) });
    e = {
      key,
      texture,
      /** the painted atlas (a fresh, detached repaint once the texture's own canvas was released) */
      get canvas() {
        const img = texture.source.data;
        return img && !img.__ph ? img : paintAtlas(snap, size);
      },
      refs: 0,
      material: null,
      size,
    };
    cache.set(key, e);
  }
  if (e.refs === 0) idle = idle.filter((k) => k !== key);
  e.refs++;
  return e;
}

/** releaseAtlas(entry) — drops a reference; unused atlases are kept briefly (LRU) then disposed */
export function releaseAtlas(e) {
  if (!e || e.refs <= 0) return;
  e.refs--;
  if (e.refs > 0) return;
  idle.push(e.key);
  while (idle.length > IDLE_KEEP) {
    const k = idle.shift();
    const old = cache.get(k);
    if (old && old.refs === 0) {
      old.texture.dispose();
      if (old.material) old.material.dispose();
      // (not through `old.canvas`: that getter would repaint a released atlas)
      const img = old.texture.source && old.texture.source.data;
      if (img && !img.__ph && typeof img.getContext === 'function') img.width = img.height = 1;
      cache.delete(k);
    }
  }
}

/** atlas cache statistics (debug) */
export function atlasCacheStats() {
  let refs = 0;
  for (const e of cache.values()) refs += e.refs;
  return { entries: cache.size, refs, idle: idle.length, painted, paintMs: Math.round(paintMs * 10) / 10 };
}
