// MUGEN CITY — vegetation texture atlas (helper of G.vegetation, module `veg`).
//
// One 2048² RGBA atlas holds every foliage card, bark strip and small-plant card so that all
// vegetation shares ONE material (trunk + crown of a tree = one geometry = one draw call).
//   * leaf cards (512²): copied from G.textures leaves_1..5 (+ a recoloured maple card) and painted
//     here (fern, willow),
//   * bark strips (256×512, two vertical tiles each): bark, bark_pine, bark_birch, bark_palm,
//     bark_sakura, bamboo (from G.textures), cactus skin + driftwood (painted here). Trunk UVs use
//     the wrap encoding `uv = (strip*16 + uTiles, 2 + vTiles)`; the shader patch in veg_render.js
//     wraps them inside the strip (textureGrad keeps mip selection seamless),
//   * small cards (256²): grass tufts, dry grass, reeds, rice, vegetables, flowers, lotus pad,
//     seaweed, twigs, corn, hedge / flowerbed tiles, a white cell for vertex-coloured solids.
// Rows are stored bottom-up (flipY = false), like the G.textures alpha cards.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { RNG } from '../core/rng.js';

export const ATLAS = 2048;

/** pixel rects [x, y (from the bottom), w, h] */
const R = {};
['broad', 'pine', 'sakura', 'maple'].forEach((k, i) => (R[k] = [i * 512, 1536, 512, 512]));
['palm', 'bamboo', 'fern', 'willow'].forEach((k, i) => (R[k] = [i * 512, 1024, 512, 512]));
export const STRIPS = ['bark', 'bark_pine', 'bark_birch', 'bark_palm', 'bark_sakura', 'bamboo', 'cactus', 'drift'];
STRIPS.forEach((k, i) => (R['s_' + k] = [i * 256, 512, 256, 512]));
['grass', 'drygrass', 'reeds', 'rice', 'veg', 'flowersA', 'flowersB', 'hedge'].forEach((k, i) => (R[k] = [i * 256, 256, 256, 256]));
['lotus', 'seaweed', 'white', 'twig', 'flowerbed', 'corn', 'clover', 'fruitcard'].forEach((k, i) => (R[k] = [i * 256, 0, 256, 256]));

/** cell(name) → [u0, v0, u1, v1] atlas UV rect (inset by half a texel) */
export function cell(name) {
  const r = R[name] || R.white;
  const e = 0.5 / ATLAS;
  return [r[0] / ATLAS + e, r[1] / ATLAS + e, (r[0] + r[2]) / ATLAS - e, (r[1] + r[3]) / ATLAS - e];
}

/** strip(name) → strip index for the bark UV wrap encoding (0..7) */
export function strip(name) {
  const i = STRIPS.indexOf(name);
  return i < 0 ? 0 : i;
}

/** metres covered by one strip (two texture tiles) vertically, per strip */
export const STRIP_TILE = { bark: 2.4, bark_pine: 2.8, bark_birch: 2, bark_palm: 1.6, bark_sakura: 2, bamboo: 0.7, cactus: 1.2, drift: 1.6 };

const SRC = {
  broad: 'leaves_1', pine: 'leaves_2', palm: 'leaves_3', bamboo: 'leaves_4', sakura: 'leaves_5',
  s_bark: 'bark', s_bark_pine: 'bark_pine', s_bark_birch: 'bark_birch', s_bark_palm: 'bark_palm',
  s_bark_sakura: 'bark_sakura', s_bamboo: 'bamboo', hedge: 'hedge', flowerbed: 'flowers',
};

let data = null;
let tex = null;
let ready = false;

/** the shared atlas texture (placeholder pixels until build() finished) */
export function atlasTexture() {
  if (tex) return tex;
  data = new Uint8Array(ATLAS * ATLAS * 4);
  // placeholder: everything transparent except the strips / white / tiles (neutral greens)
  tex = new THREE.DataTexture(data, ATLAS, ATLAS, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(4, (G.quality && G.quality.get && G.quality.get('anisotropy')) || 1);
  tex.name = 'veg_atlas';
  fillRect(R.white, 255, 255, 255, 255);
  return tex;
}

export function atlasReady() {
  return ready;
}

function fillRect(r, cr, cg, cb, ca) {
  for (let y = r[1]; y < r[1] + r[3]; y++) {
    let o = (y * ATLAS + r[0]) * 4;
    for (let x = 0; x < r[2]; x++, o += 4) {
      data[o] = cr;
      data[o + 1] = cg;
      data[o + 2] = cb;
      data[o + 3] = ca;
    }
  }
}

/** pixel source {data (rows bottom-up, RGBA), width, height} from a texture image */
function sourceOf(img) {
  if (!img) return null;
  if (img.data && img.width && img.height) return { data: img.data, width: img.width, height: img.height };
  if (img.width && img.height && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return canvasSource(c);
  }
  return null;
}

/** canvas → bottom-up source (canvas rows are top-down) */
function canvasSource(c) {
  const id = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const w = c.width, h = c.height;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(id.data.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return { data: out, width: w, height: h };
}

/** resample src into rect r; tilesY > 1 repeats the source vertically (bark strips) */
function blit(src, r, tilesY = 1) {
  const sw = src.width, sh = src.height, sd = src.data;
  const fx = sw / r[2], fy = (sh * tilesY) / r[3];
  for (let y = 0; y < r[3]; y++) {
    const sy0 = ((y + 0.5) * fy - 0.5 + sh * 8) % sh;
    const y0 = Math.floor(sy0), ty = sy0 - y0, y1 = (y0 + 1) % sh;
    let o = ((r[1] + y) * ATLAS + r[0]) * 4;
    for (let x = 0; x < r[2]; x++, o += 4) {
      // box over fx source texels horizontally (downsampling), bilinear vertically
      const sx0 = x * fx;
      const n = Math.max(1, Math.round(fx));
      let a0 = 0, a1 = 0, a2 = 0, a3 = 0;
      for (let k = 0; k < n; k++) {
        const sx = Math.min(sw - 1, Math.floor(sx0 + k));
        const i0 = (y0 * sw + sx) * 4, i1 = (y1 * sw + sx) * 4;
        a0 += sd[i0] * (1 - ty) + sd[i1] * ty;
        a1 += sd[i0 + 1] * (1 - ty) + sd[i1 + 1] * ty;
        a2 += sd[i0 + 2] * (1 - ty) + sd[i1 + 2] * ty;
        a3 += sd[i0 + 3] * (1 - ty) + sd[i1 + 3] * ty;
      }
      data[o] = a0 / n;
      data[o + 1] = a1 / n;
      data[o + 2] = a2 / n;
      data[o + 3] = src.opaque ? 255 : a3 / n;
    }
  }
}

/** transparent texels take the average opaque colour (no dark mip fringes) */
function dilate(r) {
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = r[1]; y < r[1] + r[3]; y += 2) {
    for (let x = r[0]; x < r[0] + r[2]; x += 2) {
      const o = (y * ATLAS + x) * 4;
      if (data[o + 3] > 160) {
        sr += data[o];
        sg += data[o + 1];
        sb += data[o + 2];
        n++;
      }
    }
  }
  if (!n) return;
  sr /= n;
  sg /= n;
  sb /= n;
  for (let y = r[1]; y < r[1] + r[3]; y++) {
    for (let x = r[0]; x < r[0] + r[2]; x++) {
      const o = (y * ATLAS + x) * 4;
      const a = data[o + 3] / 255;
      if (a < 0.6) {
        const k = a / 0.6;
        data[o] = data[o] * k + sr * (1 - k);
        data[o + 1] = data[o + 1] * k + sg * (1 - k);
        data[o + 2] = data[o + 2] * k + sb * (1 - k);
      }
    }
  }
}

/** maple: the broadleaf card hue-shifted to autumn reds / oranges (per-pixel, keeps shading) */
function recolourMaple() {
  const s = R.broad, d = R.maple;
  const rng = new RNG(4401);
  const blot = [];
  for (let i = 0; i < 40; i++) blot.push([rng.next() * 512, rng.next() * 512, 40 + rng.next() * 80, rng.next()]);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const so = ((s[1] + y) * ATLAS + s[0] + x) * 4;
      const o = ((d[1] + y) * ATLAS + d[0] + x) * 4;
      const r = data[so], g = data[so + 1], b = data[so + 2], a = data[so + 3];
      const lum = (r * 0.3 + g * 0.59 + b * 0.11) / 255;
      // woody parts (low saturation, brownish) stay
      const sat = g - Math.max(r, b);
      let mix = 0.35;
      for (let k = 0; k < blot.length; k++) {
        const bl = blot[k];
        const dd = (x - bl[0]) ** 2 + (y - bl[1]) ** 2;
        if (dd < bl[2] * bl[2]) mix += bl[3] * 0.6 * (1 - dd / (bl[2] * bl[2]));
      }
      mix = Math.min(1, mix);
      if (sat > 6) {
        const L = Math.min(1, lum * 1.9);
        const rr = 255 * L * (0.95 + 0.05 * mix);
        const gg = 255 * L * (0.16 + 0.42 * (1 - mix));
        const bb = 255 * L * 0.08;
        data[o] = rr;
        data[o + 1] = gg;
        data[o + 2] = bb;
      } else {
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
      }
      data[o + 3] = a;
    }
  }
}

// ------------------------------------------------------------------------------------------------
// painted cards (Canvas2D, transparent background)
// ------------------------------------------------------------------------------------------------

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const hsl = (h, s, l, a = 1) => 'hsla(' + h + ',' + s + '%,' + l + '%,' + a + ')';

/** a tapered blade from (x, y) leaning by `lean` px at the top */
function blade(ctx, x, y, h, w, lean, col, curl = 0) {
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.quadraticCurveTo(x - w * 0.3 + lean * 0.4, y - h * 0.55, x + lean + curl, y - h);
  ctx.quadraticCurveTo(x + w * 0.3 + lean * 0.45, y - h * 0.5, x + w / 2, y);
  ctx.closePath();
  ctx.fillStyle = col;
  ctx.fill();
}

const PAINT = {
  fern(ctx, W, H, rng) {
    // one frond: curved rachis, alternating pinnae shrinking to the tip
    const n = 22;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([W / 2 + Math.sin(t * 1.6) * W * 0.06, H - t * H * 0.97]);
    }
    for (let i = 2; i < n; i++) {
      const t = i / n;
      const [x, y] = pts[i];
      const len = W * 0.42 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * 0.35);
      for (const sd of [-1, 1]) {
        const ang = sd * (1.25 - t * 0.5);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang - Math.PI / 2 + sd * -0.25);
        // pinna = row of small lobes
        const L = len;
        ctx.beginPath();
        ctx.moveTo(0, -2);
        for (let k = 0; k <= 8; k++) {
          const q = k / 8;
          ctx.lineTo(q * L, -2 - Math.sin(Math.PI * q) * L * 0.12 * (1 + 0.4 * Math.sin(q * 30)));
        }
        for (let k = 8; k >= 0; k--) {
          const q = k / 8;
          ctx.lineTo(q * L, 2 + Math.sin(Math.PI * q) * L * 0.12 * (1 + 0.4 * Math.cos(q * 30)));
        }
        ctx.closePath();
        ctx.fillStyle = hsl(95 + rng.next() * 18, 52, 24 + t * 14 + rng.next() * 8);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.strokeStyle = hsl(80, 40, 22);
    ctx.lineWidth = 3;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
  },
  willow(ctx, W, H, rng) {
    // hanging strands of narrow leaves, attached along the top edge (card used hanging down)
    for (let s = 0; s < 26; s++) {
      const x0 = W * (0.08 + 0.84 * rng.next());
      const len = H * (0.55 + 0.42 * rng.next());
      const sway = (rng.next() - 0.5) * 30;
      ctx.strokeStyle = hsl(70, 30, 30, 0.9);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.quadraticCurveTo(x0 + sway * 0.3, len * 0.5, x0 + sway, len);
      ctx.stroke();
      for (let k = 0; k < 26; k++) {
        const t = k / 26;
        const x = x0 + sway * t * t, y = len * t;
        for (const sd of [-1, 1]) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(sd * (0.35 + rng.next() * 0.3));
          ctx.beginPath();
          ctx.ellipse(0, 9, 2.4, 10, 0, 0, Math.PI * 2);
          ctx.fillStyle = hsl(78 + rng.next() * 16, 48, 30 + rng.next() * 18 + t * 6);
          ctx.fill();
          ctx.restore();
        }
      }
    }
  },
  grass(ctx, W, H, rng) {
    for (let i = 0; i < 70; i++) {
      const x = W * (0.2 + 0.6 * rng.next());
      const h = H * (0.45 + 0.52 * rng.next());
      blade(ctx, x, H, h, 5 + rng.next() * 5, (x - W / 2) * 0.6 + (rng.next() - 0.5) * 50, hsl(85 + rng.next() * 25, 45 + rng.next() * 15, 22 + rng.next() * 20));
    }
  },
  drygrass(ctx, W, H, rng) {
    for (let i = 0; i < 64; i++) {
      const x = W * (0.2 + 0.6 * rng.next());
      const h = H * (0.4 + 0.55 * rng.next());
      blade(ctx, x, H, h, 4 + rng.next() * 5, (x - W / 2) * 0.7 + (rng.next() - 0.5) * 60, hsl(38 + rng.next() * 14, 35 + rng.next() * 20, 45 + rng.next() * 20));
    }
    // seed heads
    for (let i = 0; i < 10; i++) {
      const x = W * (0.25 + 0.5 * rng.next()), y = H * (0.05 + 0.3 * rng.next());
      ctx.fillStyle = hsl(40, 35, 62);
      ctx.beginPath();
      ctx.ellipse(x, y, 3, 12, (rng.next() - 0.5) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  reeds(ctx, W, H, rng) {
    for (let i = 0; i < 34; i++) {
      const x = W * (0.15 + 0.7 * rng.next());
      blade(ctx, x, H, H * (0.6 + 0.4 * rng.next()), 4 + rng.next() * 3, (rng.next() - 0.5) * 50, hsl(70 + rng.next() * 25, 35, 28 + rng.next() * 18));
    }
    for (let i = 0; i < 6; i++) {
      const x = W * (0.25 + 0.5 * rng.next()), y = H * (0.08 + 0.18 * rng.next());
      ctx.strokeStyle = hsl(60, 25, 35);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, H);
      ctx.lineTo(x + (rng.next() - 0.5) * 10, y);
      ctx.stroke();
      ctx.fillStyle = hsl(25, 45, 22);
      ctx.beginPath();
      ctx.ellipse(x, y + 14, 5, 15, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  rice(ctx, W, H, rng) {
    for (let i = 0; i < 46; i++) {
      const x = W * (0.3 + 0.4 * rng.next());
      const h = H * (0.55 + 0.4 * rng.next());
      blade(ctx, x, H, h, 4, (x - W / 2) * 1.3 + (rng.next() - 0.5) * 40, hsl(78 + rng.next() * 20, 50, 30 + rng.next() * 16), (rng.next() - 0.5) * 30);
    }
    for (let i = 0; i < 9; i++) {
      const x = W * (0.3 + 0.4 * rng.next());
      const y = H * (0.1 + 0.2 * rng.next());
      for (let k = 0; k < 8; k++) {
        ctx.fillStyle = hsl(50, 55, 55 + rng.next() * 10);
        ctx.beginPath();
        ctx.ellipse(x + k * 3 + 6, y + k * 5, 2.5, 4, 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },
  veg(ctx, W, H, rng) {
    // cabbage / daikon leaves: a round head with big outer leaves (side view)
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI / 2 + (i / 8 - 0.5) * 2.6;
      ctx.save();
      ctx.translate(W / 2, H * 0.92);
      ctx.rotate(a + Math.PI / 2);
      ctx.beginPath();
      ctx.ellipse(0, -H * 0.3, W * 0.13, H * 0.32, 0, 0, Math.PI * 2);
      ctx.fillStyle = hsl(100 + rng.next() * 15, 40, 30 + rng.next() * 12);
      ctx.fill();
      ctx.strokeStyle = hsl(90, 30, 55, 0.6);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -H * 0.55);
      ctx.stroke();
      ctx.restore();
    }
    const g = ctx.createRadialGradient(W / 2 - 15, H * 0.62, 5, W / 2, H * 0.7, W * 0.25);
    g.addColorStop(0, hsl(85, 55, 72));
    g.addColorStop(1, hsl(95, 45, 42));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(W / 2, H * 0.72, W * 0.24, H * 0.21, 0, 0, Math.PI * 2);
    ctx.fill();
  },
  flowersA(ctx, W, H, rng) {
    flowers(ctx, W, H, rng, [[340, 75, 75], [0, 0, 97], [330, 70, 60], [50, 90, 60]]);
  },
  flowersB(ctx, W, H, rng) {
    flowers(ctx, W, H, rng, [[265, 55, 62], [210, 70, 62], [52, 95, 55], [0, 0, 95]]);
  },
  lotus(ctx, W, H, rng) {
    // top view pad: green disc with a notch and radial veins
    const cx = W / 2, cy = H / 2, r = W * 0.46;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, 0.12, Math.PI * 2 - 0.12);
    ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0, hsl(95, 45, 42));
    g.addColorStop(1, hsl(105, 50, 28));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = hsl(90, 40, 52, 0.55);
    ctx.lineWidth = 2;
    for (let i = 0; i < 14; i++) {
      const a = 0.3 + (i / 14) * (Math.PI * 2 - 0.6);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * r * 0.95, cy + Math.sin(a) * r * 0.95);
      ctx.stroke();
    }
    void rng;
  },
  seaweed(ctx, W, H, rng) {
    for (let i = 0; i < 9; i++) {
      const x0 = W * (0.2 + 0.6 * rng.next());
      const ph = rng.next() * 6;
      const w = 7 + rng.next() * 7;
      ctx.beginPath();
      for (let k = 0; k <= 20; k++) {
        const t = k / 20;
        ctx.lineTo(x0 + Math.sin(t * 7 + ph) * 14 * t - w * (1 - t * 0.6), H - t * H * (0.7 + rng.next() * 0.02));
      }
      for (let k = 20; k >= 0; k--) {
        const t = k / 20;
        ctx.lineTo(x0 + Math.sin(t * 7 + ph) * 14 * t + w * (1 - t * 0.6), H - t * H * 0.71);
      }
      ctx.closePath();
      ctx.fillStyle = hsl(55 + rng.next() * 30, 45, 22 + rng.next() * 12);
      ctx.fill();
    }
  },
  twig(ctx, W, H, rng) {
    const br = (x, y, a, len, w, d) => {
      const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
      ctx.strokeStyle = hsl(28, 25, 22 + d * 5);
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (d < 4) {
        br(x2, y2, a - 0.3 - rng.next() * 0.4, len * 0.68, w * 0.7, d + 1);
        br(x2, y2, a + 0.3 + rng.next() * 0.4, len * 0.68, w * 0.7, d + 1);
      } else if (rng.next() < 0.6) {
        ctx.fillStyle = hsl(60 + rng.next() * 30, 25, 35);
        ctx.beginPath();
        ctx.arc(x2, y2, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    for (let i = 0; i < 5; i++) br(W / 2 + (rng.next() - 0.5) * 20, H, -Math.PI / 2 + (rng.next() - 0.5) * 1.2, H * 0.3, 5, 0);
  },
  corn(ctx, W, H, rng) {
    ctx.fillStyle = hsl(85, 40, 30);
    ctx.fillRect(W / 2 - 4, H * 0.08, 8, H * 0.92);
    for (let i = 0; i < 12; i++) {
      const y = H * (0.25 + 0.65 * (i / 12));
      const sd = i % 2 ? 1 : -1;
      ctx.save();
      ctx.translate(W / 2, y);
      ctx.rotate(sd * (0.8 + rng.next() * 0.4));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-6, -W * 0.25, sd * 30, -W * 0.45);
      ctx.quadraticCurveTo(6, -W * 0.22, 0, 0);
      ctx.fillStyle = hsl(80 + rng.next() * 20, 45, 30 + rng.next() * 15);
      ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = hsl(45, 50, 60);
    ctx.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      ctx.beginPath();
      ctx.moveTo(W / 2, H * 0.09);
      ctx.lineTo(W / 2 + (i - 3) * 6, H * 0.01 + Math.abs(i - 3) * 3);
      ctx.stroke();
    }
    ctx.fillStyle = hsl(50, 70, 55);
    ctx.beginPath();
    ctx.ellipse(W / 2 + 10, H * 0.5, 6, 18, 0.3, 0, Math.PI * 2);
    ctx.fill();
  },
  clover(ctx, W, H, rng) {
    // low ground cover (top view): clover / moss blobs
    for (let i = 0; i < 90; i++) {
      const x = W * (0.1 + 0.8 * rng.next()), y = H * (0.1 + 0.8 * rng.next());
      if ((x - W / 2) ** 2 + (y - H / 2) ** 2 > (W * 0.42) ** 2) continue;
      ctx.fillStyle = hsl(100 + rng.next() * 20, 45, 25 + rng.next() * 18);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + rng.next();
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * 4, y + Math.sin(a) * 4, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },
  fruitcard(ctx, W, H) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, W * 0.45, 0, Math.PI * 2);
    ctx.fill();
  },
};

function flowers(ctx, W, H, rng, cols) {
  for (let i = 0; i < 30; i++) {
    const x = W * (0.12 + 0.76 * rng.next());
    blade(ctx, x, H, H * (0.3 + 0.5 * rng.next()), 4, (rng.next() - 0.5) * 30, hsl(95 + rng.next() * 20, 40, 26 + rng.next() * 10));
  }
  for (let i = 0; i < 26; i++) {
    const x = W * (0.12 + 0.76 * rng.next()), y = H * (0.08 + 0.5 * rng.next());
    ctx.strokeStyle = hsl(100, 35, 28);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng.next() - 0.5) * 8, H);
    ctx.stroke();
    const c = cols[(rng.next() * cols.length) | 0];
    const r = 5 + rng.next() * 6;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      ctx.fillStyle = hsl(c[0], c[1], c[2] + rng.next() * 8);
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = hsl(48, 90, 55);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** opaque strips painted here */
const PAINT_STRIP = {
  cactus(ctx, W, H, rng) {
    // vertical ribs with light ridges and spine dots
    const ribs = 8;
    for (let i = 0; i < ribs; i++) {
      const x0 = (i / ribs) * W, w = W / ribs;
      const g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
      g.addColorStop(0, hsl(105, 30, 18));
      g.addColorStop(0.5, hsl(100, 32, 38));
      g.addColorStop(1, hsl(105, 30, 18));
      ctx.fillStyle = g;
      ctx.fillRect(x0, 0, w, H);
      for (let y = 6; y < H; y += 14 + rng.next() * 4) {
        ctx.fillStyle = hsl(50, 25, 80);
        ctx.fillRect(x0 + w / 2 - 1.5, y, 3, 3);
      }
    }
  },
  drift(ctx, W, H, rng) {
    ctx.fillStyle = hsl(35, 10, 62);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 80; i++) {
      const x = rng.next() * W;
      ctx.strokeStyle = hsl(30, 10, 35 + rng.next() * 40, 0.5);
      ctx.lineWidth = 1 + rng.next() * 2.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + (rng.next() - 0.5) * 12, H * 0.3, x + (rng.next() - 0.5) * 12, H * 0.7, x, H);
      ctx.stroke();
    }
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = hsl(30, 15, 25, 0.8);
      ctx.beginPath();
      ctx.ellipse(rng.next() * W, rng.next() * H, 3 + rng.next() * 3, 8 + rng.next() * 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  },
};

/**
 * *build() — job generator: waits for the G.textures sources, copies / paints every cell and
 * uploads the atlas. Placeholder pixels are shown until it finishes (vegetation stays hidden).
 */
export function* build() {
  atlasTexture();
  const T = G.textures;
  const keys = [...new Set(Object.values(SRC))];
  if (T && T.whenReady) for (const k of keys) T.whenReady(k).catch(() => {});
  // painted cards first (no dependency)
  const rng = new RNG(9137);
  for (const name of Object.keys(PAINT)) {
    const r = R[name];
    const c = canvas(r[2], r[3]);
    try {
      PAINT[name](c.getContext('2d'), r[2], r[3], rng);
    } catch (_) {
      /* canvas unavailable: the cell stays transparent */
    }
    blit(canvasSource(c), r);
    dilate(r);
    yield;
  }
  for (const name of Object.keys(PAINT_STRIP)) {
    const r = R['s_' + name];
    const c = canvas(r[2], r[3]);
    try {
      PAINT_STRIP[name](c.getContext('2d'), r[2], r[3], rng);
    } catch (_) {
      /* ignore */
    }
    const s = canvasSource(c);
    s.opaque = true;
    blit(s, r);
    yield;
  }
  // texture sources from G.textures (time-sliced generation by the tex module)
  let waited = 0;
  for (const [cellName, key] of Object.entries(SRC)) {
    while (T && T.ready && !T.ready(key) && waited < 3000) {
      waited++;
      yield G.jobs && G.jobs.NEXT_FRAME !== undefined ? G.jobs.NEXT_FRAME : undefined;
    }
    let src = null;
    try {
      const set = T.getSet(key);
      src = sourceOf(set && set.map && set.map.image);
    } catch (_) {
      src = null;
    }
    const r = R[cellName];
    if (src) {
      const isStrip = cellName.indexOf('s_') === 0;
      if (isStrip || cellName === 'hedge' || cellName === 'flowerbed') src = { data: src.data, width: src.width, height: src.height, opaque: true };
      blit(src, r, isStrip ? 2 : 1);
      if (!isStrip && cellName !== 'hedge' && cellName !== 'flowerbed') dilate(r);
    } else fillRect(r, 70, 100, 50, cellName.indexOf('s_') === 0 ? 255 : 0);
    yield;
  }
  recolourMaple();
  dilate(R.maple);
  yield;
  tex.needsUpdate = true;
  ready = true;
}

/** average sRGB colour (0..1) of a cell's opaque texels — impostor / canopy tints */
export function cellAverage(name) {
  const r = R[name] || R.white;
  let sr = 0, sg = 0, sb = 0, n = 0;
  if (!data) return [0.3, 0.45, 0.2];
  for (let y = r[1]; y < r[1] + r[3]; y += 4) {
    for (let x = r[0]; x < r[0] + r[2]; x += 4) {
      const o = (y * ATLAS + x) * 4;
      if (data[o + 3] > 128) {
        sr += data[o];
        sg += data[o + 1];
        sb += data[o + 2];
        n++;
      }
    }
  }
  return n ? [sr / n / 255, sg / n / 255, sb / n / 255] : [0.3, 0.45, 0.2];
}

export function disposeAtlas() {
  if (tex) tex.dispose();
  tex = null;
  data = null;
  ready = false;
}
