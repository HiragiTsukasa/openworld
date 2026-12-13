// MUGEN CITY — effect texture generators (tex module): particle / sprite atlases (4 × 4 grids),
// light glow, lens flare, smoke, fire, cloud puffs, data noise, caustics, water normals.
//
// Sprites are alpha DataTextures with colour dilated into transparent texels (no dark fringes in
// the mips). particle_atlas cells are greyscale (tint with the particle colour); the stand-alone
// `fire` key is pre-coloured. noise / water_normal / water_ripple are linear data (NoColorSpace).

import { RNG } from '../core/rng.js';
import { texSize, makeCanvas, fbm, worley, warp, white, Slicer, flush, normalCanvas, alphaData, rrect, fillTextFit, FONT_LATIN, sstep } from './tex_core.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const TAU = Math.PI * 2;

function softBlob(ctx, cx, cy, r, rgb, a) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
  g.addColorStop(0.5, 'rgba(' + rgb + ',' + a * 0.45 + ')');
  g.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
}

/** per-pixel alpha billow into a square region: alpha = shape(noise, radial) */
function noiseSprite(ctx, x0, y0, s, F, fs, fn) {
  const img = ctx.createImageData(s, s);
  const d = img.data;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const u = (x + 0.5) / s;
      const v = (y + 0.5) / s;
      const n = F[(Math.floor(v * fs) % fs) * fs + (Math.floor(u * fs) % fs)];
      const o = fn(u * 2 - 1, v * 2 - 1, n);
      const j = (y * s + x) * 4;
      d[j] = o[0];
      d[j + 1] = o[1];
      d[j + 2] = o[2];
      d[j + 3] = clamp01(o[3]) * 255;
    }
  }
  ctx.putImageData(img, x0, y0);
}

// ---------------------------------------------------------------------------------------------
// particle_atlas
// ---------------------------------------------------------------------------------------------

const PARTICLE_CELLS = ['soft', 'smoke1', 'smoke2', 'fire1', 'fire2', 'spark', 'debris', 'drop', 'ring', 'star', 'leaf', 'glass', 'flash', 'puff', 'line', 'dot'];

const smokeShape = (k) => (u, v, n) => {
  const r = Math.sqrt(u * u + v * v);
  const edge = 1 - sstep(0.35, 0.98, r + (n - 0.5) * 0.55);
  const a = edge * (0.55 + (n - 0.5) * 1.4) * k;
  const lum = 200 + (n - 0.5) * 90 - v * 24;
  return [lum, lum, lum, a];
};
const fireShape = (u, v, n) => {
  // rounded base, swaying body, separate tongues towards the top (h: 0 bottom .. 1 top)
  const h = clamp01((1 - v) / 2);
  const sway = (n - 0.5) * 0.7 * h;
  const width = 0.62 * Math.pow(1 - h, 0.55) + 0.04;
  const base = v > 0.45 ? Math.sqrt(u * u + Math.pow((v - 0.45) / 0.5, 2)) / 0.62 : 0;
  const dd = Math.max(Math.abs(u - sway) / width, base);
  let a = 1 - sstep(0.55, 1.0, dd + (n - 0.5) * 0.35);
  a *= sstep(0, 0.25, n * 1.3 - h * 1.25 + 0.3);
  const lum = 255 * (0.75 + 0.25 * a);
  return [lum, lum, lum, clamp01(a * (1.15 - h * 0.3))];
};

function* particleAtlas(key, seed) {
  const S = texSize(512);
  const cs = S / 4;
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const rng = new RNG(seed);
  const F1 = yield* fbm(cs, { period: 4, octaves: 5, gain: 0.55, mode: 'billow', seed });
  const F2 = yield* fbm(cs, { period: 3, octaves: 5, gain: 0.6, seed: seed + 1 });
  const F3 = yield* fbm(cs, { period: 5, periodY: 3, octaves: 4, seed: seed + 2 });
  const F4 = yield* fbm(cs, { period: 4, octaves: 5, gain: 0.55, seed: seed + 3 });
  const W = '255,255,255';
  for (let i = 0; i < 16; i++) {
    const name = PARTICLE_CELLS[i];
    const x0 = (i % 4) * cs;
    const y0 = Math.floor(i / 4) * cs;
    const cx = x0 + cs / 2;
    const cy = y0 + cs / 2;
    const r = cs * 0.45;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, cs, cs);
    ctx.clip();
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#fff';
    switch (name) {
      case 'soft':
        softBlob(ctx, cx, cy, r, W, 1);
        break;
      case 'smoke1':
        noiseSprite(ctx, x0, y0, cs, F4, cs, smokeShape(1));
        break;
      case 'smoke2':
        noiseSprite(ctx, x0, y0, cs, F2, cs, smokeShape(0.9));
        break;
      case 'puff':
        noiseSprite(ctx, x0, y0, cs, F2, cs, (u, v, n) => {
          const o = smokeShape(1.2)(u * 1.15, v * 1.15, n);
          o[0] = o[1] = o[2] = 240;
          return o;
        });
        break;
      case 'fire1':
        noiseSprite(ctx, x0, y0, cs, F3, cs, fireShape);
        break;
      case 'fire2':
        noiseSprite(ctx, x0, y0, cs, F4, cs, (u, v, n) => fireShape(u * 1.2, v, n));
        break;
      case 'spark': {
        softBlob(ctx, cx, cy, r * 0.5, W, 1);
        const g = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.5, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cy - r * 0.05, r * 2, r * 0.1);
        break;
      }
      case 'debris':
      case 'glass': {
        const k = name === 'glass' ? 3 : 7;
        ctx.beginPath();
        for (let q = 0; q < k; q++) {
          const a = (q / k) * TAU + rng.range(-0.3, 0.3);
          const rr = r * rng.range(0.45, 0.85);
          if (q === 0) ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
          else ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        ctx.closePath();
        if (name === 'glass') {
          ctx.fillStyle = 'rgba(235,245,255,0.55)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.95)';
          ctx.lineWidth = cs * 0.02;
          ctx.stroke();
        } else {
          const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(1, '#8a8a8a');
          ctx.fillStyle = g;
          ctx.fill();
        }
        break;
      }
      case 'drop': {
        const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.7, 'rgba(255,255,255,0.8)');
        g.addColorStop(1, 'rgba(255,255,255,1)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, r * 0.1, r * 0.9, 0, 0, TAU);
        ctx.fill();
        break;
      }
      case 'ring': {
        const g = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 0.92);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.6, 'rgba(255,255,255,0.9)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x0, y0, cs, cs);
        break;
      }
      case 'star':
      case 'flash': {
        softBlob(ctx, cx, cy, r * (name === 'flash' ? 0.9 : 0.6), W, 0.95);
        const rays = name === 'flash' ? 8 : 4;
        for (let q = 0; q < rays; q++) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate((q / rays) * Math.PI + (name === 'flash' ? rng.range(-0.1, 0.1) : 0));
          const len = r * (name === 'flash' ? rng.range(0.7, 1) : 1);
          const g = ctx.createLinearGradient(-len, 0, len, 0);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(0.5, 'rgba(255,255,255,1)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(-len, 0);
          ctx.lineTo(0, -r * 0.05);
          ctx.lineTo(len, 0);
          ctx.lineTo(0, r * 0.05);
          ctx.fill();
          ctx.restore();
        }
        break;
      }
      case 'leaf': {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(0.6);
        ctx.beginPath();
        ctx.moveTo(0, r * 0.75);
        ctx.bezierCurveTo(r * 0.55, r * 0.3, r * 0.45, -r * 0.5, 0, -r * 0.8);
        ctx.bezierCurveTo(-r * 0.45, -r * 0.5, -r * 0.55, r * 0.3, 0, r * 0.75);
        const g = ctx.createLinearGradient(-r * 0.5, 0, r * 0.5, 0);
        g.addColorStop(0, '#c8c8c8');
        g.addColorStop(0.5, '#ffffff');
        g.addColorStop(1, '#b0b0b0');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(150,150,150,0.8)';
        ctx.lineWidth = cs * 0.012;
        ctx.beginPath();
        ctx.moveTo(0, r * 0.75);
        ctx.lineTo(0, -r * 0.7);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'line': {
        const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.5, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - r * 0.05, cy - r, r * 0.1, r * 2);
        break;
      }
      default: {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.5, 0, TAU);
        ctx.fill();
        softBlob(ctx, cx, cy, r * 0.62, W, 0.5);
      }
    }
    ctx.restore();
    flush(ctx);
    yield;
  }
  return { map: yield* alphaData(ctx, 4), meta: {} };
}

// ---------------------------------------------------------------------------------------------
// sprite_atlas (UI-in-world markers: white shapes, soft anti-aliased edges)
// ---------------------------------------------------------------------------------------------

const SPRITE_CELLS = ['glow', 'cone', 'shadow', 'arrow', 'ring', 'cross', 'heart', 'yen', 'star', 'exclaim', 'question', 'dot', 'square', 'triangle', 'bolt', 'chevron'];

function* spriteAtlas(key, seed) {
  const S = texSize(512);
  const cs = S / 4;
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  for (let i = 0; i < 16; i++) {
    const name = SPRITE_CELLS[i];
    const x0 = (i % 4) * cs;
    const y0 = Math.floor(i / 4) * cs;
    const cx = x0 + cs / 2;
    const cy = y0 + cs / 2;
    const r = cs * 0.4;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, cs, cs);
    ctx.clip();
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = r * 0.16;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    switch (name) {
      case 'glow':
        softBlob(ctx, cx, cy, r * 1.12, '255,255,255', 1);
        break;
      case 'cone': {
        // vertical light beam: bright at the top, fading down and to the sides
        const g = ctx.createLinearGradient(0, y0, 0, y0 + cs);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.15, y0 + cs * 0.04);
        ctx.lineTo(cx + r * 0.15, y0 + cs * 0.04);
        ctx.lineTo(cx + r * 1.1, y0 + cs * 0.98);
        ctx.lineTo(cx - r * 1.1, y0 + cs * 0.98);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'shadow': {
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 1.1);
        g.addColorStop(0, 'rgba(0,0,0,0.85)');
        g.addColorStop(0.6, 'rgba(0,0,0,0.5)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x0, y0, cs, cs);
        break;
      }
      case 'arrow':
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx + r * 0.8, cy + r * 0.05);
        ctx.lineTo(cx + r * 0.3, cy + r * 0.05);
        ctx.lineTo(cx + r * 0.3, cy + r);
        ctx.lineTo(cx - r * 0.3, cy + r);
        ctx.lineTo(cx - r * 0.3, cy + r * 0.05);
        ctx.lineTo(cx - r * 0.8, cy + r * 0.05);
        ctx.closePath();
        ctx.fill();
        break;
      case 'ring':
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.85, 0, TAU);
        ctx.stroke();
        break;
      case 'cross':
        ctx.lineWidth = r * 0.26;
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.7, cy - r * 0.7);
        ctx.lineTo(cx + r * 0.7, cy + r * 0.7);
        ctx.moveTo(cx + r * 0.7, cy - r * 0.7);
        ctx.lineTo(cx - r * 0.7, cy + r * 0.7);
        ctx.stroke();
        break;
      case 'heart':
        ctx.beginPath();
        ctx.moveTo(cx, cy + r * 0.85);
        ctx.bezierCurveTo(cx - r * 1.25, cy, cx - r * 0.75, cy - r * 1.05, cx, cy - r * 0.45);
        ctx.bezierCurveTo(cx + r * 0.75, cy - r * 1.05, cx + r * 1.25, cy, cx, cy + r * 0.85);
        ctx.fill();
        break;
      case 'yen':
        ctx.lineWidth = r * 0.12;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.92, 0, TAU);
        ctx.stroke();
        fillTextFit(ctx, '¥', cx, cy + r * 0.05, r * 1.2, r * 1.3, { family: FONT_LATIN, weight: '800' });
        break;
      case 'star':
        ctx.beginPath();
        for (let q = 0; q < 10; q++) {
          const rr = q % 2 ? r * 0.42 : r;
          const a = -Math.PI / 2 + (q * Math.PI) / 5;
          ctx.lineTo(cx + Math.cos(a) * rr, cy + r * 0.08 + Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        break;
      case 'exclaim':
      case 'question':
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.fill();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = '#000';
        fillTextFit(ctx, name === 'exclaim' ? '!' : '?', cx, cy + r * 0.06, r * 1.2, r * 1.45, { family: FONT_LATIN, weight: '900' });
        ctx.globalCompositeOperation = 'source-over';
        break;
      case 'dot':
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.5, 0, TAU);
        ctx.fill();
        break;
      case 'square':
        rrect(ctx, cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6, r * 0.2);
        ctx.fill();
        break;
      case 'triangle':
        ctx.beginPath();
        ctx.moveTo(cx, cy - r * 0.9);
        ctx.lineTo(cx + r * 0.95, cy + r * 0.75);
        ctx.lineTo(cx - r * 0.95, cy + r * 0.75);
        ctx.closePath();
        ctx.fill();
        break;
      case 'bolt':
        ctx.beginPath();
        ctx.moveTo(cx + r * 0.2, cy - r);
        ctx.lineTo(cx - r * 0.55, cy + r * 0.1);
        ctx.lineTo(cx - r * 0.02, cy + r * 0.1);
        ctx.lineTo(cx - r * 0.25, cy + r);
        ctx.lineTo(cx + r * 0.6, cy - r * 0.15);
        ctx.lineTo(cx + r * 0.05, cy - r * 0.15);
        ctx.closePath();
        ctx.fill();
        break;
      default:
        ctx.lineWidth = r * 0.26;
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.75, cy + r * 0.05);
        ctx.lineTo(cx, cy - r * 0.6);
        ctx.lineTo(cx + r * 0.75, cy + r * 0.05);
        ctx.moveTo(cx - r * 0.75, cy + r * 0.7);
        ctx.lineTo(cx, cy + r * 0.05);
        ctx.lineTo(cx + r * 0.75, cy + r * 0.7);
        ctx.stroke();
    }
    ctx.restore();
    flush(ctx);
    if (i & 1) yield;
  }
  return { map: yield* alphaData(ctx, 4), meta: {} };
}

// ---------------------------------------------------------------------------------------------
// glow, flare, smoke, fire, cloud
// ---------------------------------------------------------------------------------------------

function* lightGlow(key, seed) {
  const S = texSize(256);
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const h = S / 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const r = Math.sqrt((x + 0.5 - h) * (x + 0.5 - h) + (y + 0.5 - h) * (y + 0.5 - h)) / h;
      // tight hot core + inverse-square-ish halo that reaches zero at the edge
      const core = Math.exp(-r * r * 90);
      const halo = Math.max(0, 1 / (1 + r * r * 40) - 1 / 41) * 1.025;
      const a = clamp01(core * 0.45 + halo * 0.8);
      const j = (y * S + x) * 4;
      d[j] = 255;
      d[j + 1] = 255;
      d[j + 2] = 255;
      d[j + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  yield;
  return { map: yield* alphaData(ctx, 2), meta: {} };
}

function* flare(key, seed) {
  const S = texSize(256);
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const rng = new RNG(seed);
  const h = S / 2;
  softBlob(ctx, h, h, h * 0.55, '255,255,255', 0.9);
  softBlob(ctx, h, h, h * 0.18, '255,255,255', 1);
  // streaks: long anamorphic horizontal + 6 star rays
  for (let q = 0; q < 7; q++) {
    const ang = q === 0 ? 0 : (q / 6) * Math.PI + rng.range(-0.08, 0.08);
    const len = q === 0 ? h : h * rng.range(0.45, 0.8);
    const wid = q === 0 ? h * 0.03 : h * 0.015;
    ctx.save();
    ctx.translate(h, h);
    ctx.rotate(ang);
    const g = ctx.createLinearGradient(-len, 0, len, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,' + (q === 0 ? 0.9 : 0.7) + ')');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.lineTo(0, -wid);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, wid);
    ctx.fill();
    ctx.restore();
  }
  // faint halo ring
  const g = ctx.createRadialGradient(h, h, h * 0.62, h, h, h * 0.8);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  flush(ctx);
  yield;
  return { map: yield* alphaData(ctx, 2), meta: {} };
}

function* smokeTex(key, seed) {
  const S = texSize(256);
  const F = yield* fbm(S, { period: 4, octaves: 6, gain: 0.55, seed });
  const G2 = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 1 });
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const Sl = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = ((x + 0.5) / S) * 2 - 1;
      const v = ((y + 0.5) / S) * 2 - 1;
      const r = Math.sqrt(u * u + v * v) + (G2[i] - 0.5) * 0.5;
      const edge = 1 - sstep(0.3, 0.95, r);
      const a = clamp01(edge * (0.4 + (F[i] - 0.4) * 1.6));
      // self-shadowing: lit from above
      const lum = 170 + F[i] * 70 - v * 30;
      const j = i * 4;
      d[j] = lum;
      d[j + 1] = lum;
      d[j + 2] = lum + 4;
      d[j + 3] = a * 255;
    }
    if (Sl.due()) yield;
  }
  ctx.putImageData(img, 0, 0);
  return { map: yield* alphaData(ctx, 3), meta: {} };
}

function* fireTex(key, seed) {
  const S = texSize(256);
  const F = yield* fbm(S, { period: 4, periodY: 2, octaves: 5, seed });
  const W2 = yield* fbm(S, { period: 3, octaves: 3, seed: seed + 1 });
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const Sl = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = ((x + 0.5) / S) * 2 - 1 + (W2[i] - 0.5) * 0.35 * (1 - y / S);
      const v = ((y + 0.5) / S) * 2 - 1;
      const o = fireShape(u, v, F[i]);
      const t = o[3];
      // temperature ramp: dark red edge → orange → yellow → white core
      const r = 255;
      const g = 70 + 185 * Math.pow(t, 0.8);
      const b = 10 + 220 * Math.pow(t, 2.6);
      const j = i * 4;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = clamp01(t * 1.2) * 255;
    }
    if (Sl.due()) yield;
  }
  ctx.putImageData(img, 0, 0);
  return { map: yield* alphaData(ctx, 3), meta: {} };
}

function* cloudTex(key, seed) {
  // cumulus puff sprite: billowy silhouette, bright tops, grey flat-ish base
  const S = texSize(512);
  const F = yield* fbm(S, { period: 5, octaves: 6, gain: 0.52, mode: 'billow', seed });
  const B = yield* fbm(S, { period: 2, octaves: 3, seed: seed + 1 });
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const rng = new RNG(seed);
  const lobes = [];
  for (let k = 0; k < 7; k++) lobes.push([rng.range(-0.55, 0.55), rng.range(-0.25, 0.25) - Math.abs(k - 3) * 0.04, rng.range(0.28, 0.45)]);
  const Sl = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = ((x + 0.5) / S) * 2 - 1;
      const v = ((y + 0.5) / S) * 2 - 1;
      let m = 0;
      for (const [lx, ly, lr] of lobes) {
        const dx = (u - lx) / lr;
        const dy = (v - ly) / lr;
        m = Math.max(m, 1 - (dx * dx + dy * dy));
      }
      const base = 1 - sstep(0.2, 0.45, v);
      const dens = m > 0 ? clamp01((m + ((F[i] - 0.5) * 0.9 + (B[i] - 0.5) * 0.3) * sstep(0, 0.35, m)) * 1.6) * base : 0;
      const a = sstep(0.05, 0.5, dens);
      const lit = clamp01(0.55 - v * 0.65 + (F[i] - 0.5) * 0.5);
      const lum = 150 + lit * 105;
      const j = i * 4;
      d[j] = lum;
      d[j + 1] = lum + 2;
      d[j + 2] = lum + 8;
      d[j + 3] = a * 255;
    }
    if (Sl.due()) yield;
  }
  ctx.putImageData(img, 0, 0);
  return { map: yield* alphaData(ctx, 3), meta: {} };
}

// ---------------------------------------------------------------------------------------------
// data textures: noise, caustics, water normals
// ---------------------------------------------------------------------------------------------

function* noiseTex(key, seed) {
  // RGBA data (linear): R low-freq fBm, G mid fBm, B ridged, A cellular (worley f1) — all tileable
  const S = texSize(256);
  const R = yield* fbm(S, { period: 4, octaves: 5, seed });
  const Gf = yield* fbm(S, { period: 16, octaves: 3, seed: seed + 1 });
  const B = yield* fbm(S, { period: 8, octaves: 4, mode: 'ridged', seed: seed + 2 });
  const W = yield* worley(S, { period: 8, seed: seed + 3 });
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = ((S - 1 - y) * S + x) * 4;
      data[j] = clamp01(R[i]) * 255;
      data[j + 1] = clamp01(Gf[i]) * 255;
      data[j + 2] = clamp01(B[i]) * 255;
      data[j + 3] = clamp01(W.f1[i]) * 255;
    }
  }
  return { map: { data, width: S, height: S }, meta: { channels: 'r: fbm 4, g: fbm 16, b: ridged 8, a: worley f1 8' } };
}

function* caustics(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const A = yield* worley(S, { period: 6, seed, jitter: 0.9 });
  const B = yield* worley(S, { period: 9, seed: seed + 1, jitter: 0.9 });
  const wx = yield* fbm(S, { period: 3, octaves: 3, seed: seed + 2 });
  const wy = yield* fbm(S, { period: 3, octaves: 3, seed: seed + 3 });
  const E = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = Math.exp(-(A.f2[i] - A.f1[i]) * 9);
    const b = Math.exp(-(B.f2[i] - B.f1[i]) * 11);
    E[i] = a * 0.65 + b * 0.5;
  }
  const C = yield* warp(E, S, wx, wy, S * 0.06);
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let i = 0; i < N; i++) {
    const v = clamp01(Math.pow(C[i], 1.6) * 1.3);
    const j = i * 4;
    d[j] = v * 235;
    d[j + 1] = v * 250;
    d[j + 2] = v * 255;
    d[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: c, meta: { tile: 4, kind: 'caustics' } };
}

/** tileable wave height field: directional sines with integer wave vectors + fBm detail */
function* waveField(S, seed, waves, detail, wk, dk) {
  const rng = new RNG(seed);
  const W = [];
  for (let k = 0; k < waves; k++) {
    const kx = rng.irange(-9, 9) || 1;
    const ky = rng.irange(1, 9);
    W.push([kx, ky, rng.next() * TAU, Math.pow(kx * kx + ky * ky, -0.65) * (0.6 + rng.next() * 0.8)]);
  }
  const D = yield* fbm(S, { period: detail, octaves: 3, gain: 0.45, seed: seed + 7 });
  const H = new Float32Array(S * S);
  const Sl = new Slicer();
  // sin(a(x) + b(y)) = sin a · cos b + cos a · sin b: one sin / cos table per wave along x, two
  // values per wave and row — no trigonometry per pixel
  const sx = new Float64Array(waves * S);
  const cx = new Float64Array(waves * S);
  const amps = new Float64Array(waves);
  const sy = new Float64Array(waves);
  const cy = new Float64Array(waves);
  for (let k = 0; k < waves; k++) {
    const w = W[k];
    amps[k] = w[3];
    for (let x = 0; x < S; x++) {
      const a = (TAU * w[0] * x) / S + w[2];
      sx[k * S + x] = Math.sin(a);
      cx[k * S + x] = Math.cos(a);
    }
  }
  for (let y = 0; y < S; y++) {
    for (let k = 0; k < waves; k++) {
      const b = (TAU * W[k][1] * y) / S;
      sy[k] = Math.sin(b);
      cy[k] = Math.cos(b);
    }
    const row = y * S;
    for (let x = 0; x < S; x++) {
      let h = 0;
      for (let k = 0, o = x; k < waves; k++, o += S) {
        // sharpened crests (trochoid-ish)
        const s = sx[o] * cy[k] + cx[o] * sy[k];
        h += amps[k] * (s - 0.25 * s * s);
      }
      H[row + x] = h * wk + D[row + x] * dk;
    }
    if (Sl.due()) yield;
  }
  return H;
}

function* waterNormal(key, seed) {
  const S = texSize(512);
  const H = yield* waveField(S, seed, 16, 6, 0.35, 0.25);
  const n = yield* normalCanvas(H, S, 3.2, { wrap: true });
  return { map: n, meta: { tile: 'see water.js', kind: 'normal' } };
}

function* waterRipple(key, seed) {
  const S = texSize(512);
  const H = yield* waveField(S, seed, 14, 16, 0.1, 0.4);
  const n = yield* normalCanvas(H, S, 2.2, { wrap: true });
  return { map: n, meta: { kind: 'normal', scale: 'fine' } };
}

// ---------------------------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------------------------

const SPRITE = (gen, base, extra) => Object.assign({ gen, base, baseAlpha: 0, maps: '', alpha: true, dataMap: true, clamp: true }, extra || null);

export const FX = {
  particle_atlas: SPRITE(particleAtlas, 0xffffff, { meta: { kind: 'atlas', grid: { cols: 4, rows: 4, cells: PARTICLE_CELLS }, tint: 'greyscale' } }),
  sprite_atlas: SPRITE(spriteAtlas, 0xffffff, { meta: { kind: 'atlas', grid: { cols: 4, rows: 4, cells: SPRITE_CELLS } } }),
  light_glow: SPRITE(lightGlow, 0xffffff, { meta: { kind: 'sprite', additive: true } }),
  flare: SPRITE(flare, 0xffffff, { meta: { kind: 'sprite', additive: true } }),
  smoke: SPRITE(smokeTex, 0xdddddd, { meta: { kind: 'sprite' } }),
  fire: SPRITE(fireTex, 0xff9a30, { meta: { kind: 'sprite', additive: true } }),
  cloud: SPRITE(cloudTex, 0xf0f2f6, { meta: { kind: 'sprite' } }),
  noise: { gen: noiseTex, base: 0x808080, data: true, dataMap: true, maps: '', meta: { kind: 'data' } },
  caustics: { gen: caustics, base: 0x000000, maps: '', meta: { tile: 4, kind: 'caustics' } },
  water_normal: { gen: waterNormal, base: 0x8080ff, data: true, maps: '', meta: { kind: 'normal' } },
  water_ripple: { gen: waterRipple, base: 0x8080ff, data: true, maps: '', meta: { kind: 'normal' } },
};
