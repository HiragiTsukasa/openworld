// MUGEN CITY — landmarks: procedural shelf goods. `drawGoods` paints one sign-atlas cell with a
// front view of a stocked shelf level (bags, boxes, bottles, cups, magazines, ammo, oil cans,
// parts) with facings, labels, a price rail and the shadow of the shelf above. Shelves and
// fridges show these strips as one quad per ~0.9 m instead of a box per product.
// Fictional packaging only: abstract marks, no real brands.

export const GOODS_KINDS = ['snack', 'box', 'drink', 'cup', 'book', 'ammo', 'oil', 'parts', 'bento'];

const PAL = {
  snack: ['#e53935', '#fdd835', '#fb8c00', '#43a047', '#1e88e5', '#8e24aa', '#f06292', '#00acc1', '#c0ca33', '#6d4c41'],
  box: ['#ffffff', '#1e88e5', '#e53935', '#43a047', '#fdd835', '#3949ab', '#ff7043', '#90a4ae', '#f8bbd0'],
  drink: ['#2e7d32', '#4fc3f7', '#b71c1c', '#6d4c41', '#fb8c00', '#c0ca33', '#e1f5fe', '#1a237e', '#f9a825'],
  cup: ['#e53935', '#fdd835', '#ffffff', '#fb8c00', '#1e88e5', '#43a047', '#212121'],
  book: ['#ff3d71', '#2de2e6', '#ffd23f', '#ffffff', '#1d3b6e', '#e53935', '#8e24aa', '#43a047'],
  ammo: ['#2b2d31', '#4a5a3a', '#7a1f1f', '#3a3f47', '#6b5a3a', '#1f2a44'],
  oil: ['#1f5fb8', '#ffd23f', '#e53935', '#151517', '#ffffff', '#2e7d32'],
  parts: ['#ff8a2d', '#1f5fb8', '#2b2d31', '#e53935', '#90a4ae', '#ffd23f'],
  bento: ['#2b2d31', '#e53935', '#43a047', '#fdd835', '#fb8c00', '#ffffff'],
};
const BACK = { ammo: '#30333a', parts: '#3b4047', oil: '#c9ced3' };
const LABEL = { ammo: ['#f2c41d', '#e8e2d0', '#c9a24a'], parts: ['#ffffff', '#151517'] };

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return 'rgb(' + f((n >> 16) & 255) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
}

/** 3D-ish vertical gradient over an item: light from the top-left, darker right edge */
function gloss(c, x, y, w, h, a) {
  const g = c.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, 'rgba(255,255,255,' + 0.28 * a + ')');
  g.addColorStop(0.35, 'rgba(255,255,255,0)');
  g.addColorStop(0.8, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,' + 0.3 * a + ')');
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
}

/** text-like scribbles on a label */
function marks(c, x, y, w, rows, colr, k) {
  c.fillStyle = colr;
  for (let i = 0; i < rows; i++) c.fillRect(x, y + i * 3 * k, w * (i % 2 ? 0.6 : 0.9), 1.2 * k);
}

function item(c, kind, x, base, w, h, a, b, lab, rnd, k) {
  const top = base - h;
  switch (kind) {
    case 'drink': {
      // bottle: body, shoulder, neck, cap, wrap label
      const nw = w * 0.42;
      const sh = h * 0.28;
      c.fillStyle = a;
      c.fillRect(x, top + sh, w, h - sh);
      c.beginPath();
      c.moveTo(x, top + sh);
      c.lineTo(x + (w - nw) * 0.5, top + sh * 0.35);
      c.lineTo(x + (w + nw) * 0.5, top + sh * 0.35);
      c.lineTo(x + w, top + sh);
      c.fill();
      c.fillRect(x + (w - nw) * 0.5, top + 2 * k, nw, sh * 0.4);
      c.fillStyle = b;
      c.fillRect(x + (w - nw) * 0.5 - 0.5, top, nw + 1, 3 * k);
      c.fillStyle = lab;
      c.fillRect(x, top + h * 0.45, w, h * 0.28);
      c.fillStyle = b;
      c.fillRect(x + 1, top + h * 0.5, w - 2, h * 0.08);
      gloss(c, x, top + sh * 0.35, w, h - sh * 0.35, 1.2);
      break;
    }
    case 'cup': {
      const inset = w * 0.12;
      c.fillStyle = a;
      c.beginPath();
      c.moveTo(x, top);
      c.lineTo(x + w, top);
      c.lineTo(x + w - inset, base);
      c.lineTo(x + inset, base);
      c.fill();
      c.fillStyle = '#eceff1';
      c.fillRect(x - 0.5, top, w + 1, 4 * k);
      c.fillStyle = b;
      c.fillRect(x + inset * 0.5, top + h * 0.4, w - inset, h * 0.22);
      marks(c, x + w * 0.25, top + h * 0.72, w * 0.5, 2, lab, k);
      gloss(c, x, top, w, h, 1);
      break;
    }
    case 'snack': {
      // pillow bag with crimped top and bottom
      c.fillStyle = a;
      c.beginPath();
      c.moveTo(x + 1, base);
      c.quadraticCurveTo(x - 1, top + h * 0.5, x + 1, top + 3 * k);
      c.lineTo(x + w - 1, top + 3 * k);
      c.quadraticCurveTo(x + w + 1, top + h * 0.5, x + w - 1, base);
      c.fill();
      c.fillStyle = shade(a.charAt(0) === '#' ? a : '#888888', 0.7);
      for (let i = 0; i < w - 2; i += 3 * k) c.fillRect(x + 1 + i, top + (i % (6 * k) < 3 * k ? 0 : 1.5 * k), 2 * k, 3 * k);
      c.fillStyle = lab;
      c.beginPath();
      c.ellipse(x + w * 0.5, top + h * 0.42, w * 0.3, h * 0.16, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = b;
      c.fillRect(x + w * 0.18, top + h * 0.66, w * 0.64, h * 0.12);
      gloss(c, x, top + 3 * k, w, h - 3 * k, 1.3);
      break;
    }
    case 'book': {
      c.fillStyle = a;
      c.fillRect(x, top, w, h);
      c.fillStyle = b;
      c.fillRect(x + 2 * k, top + h * 0.3, w - 4 * k, h * 0.45);
      c.fillStyle = lab;
      c.fillRect(x + 1, top + 2 * k, w - 2, h * 0.16);
      marks(c, x + 3 * k, top + h * 0.8, w - 6 * k, 2, '#222', k);
      gloss(c, x, top, w, h, 0.8);
      break;
    }
    case 'ammo': {
      // small cartridge boxes, stacked
      const bh = h * 0.5;
      for (let j = 0; j < 2; j++) {
        const y0 = base - bh * (j + 1) + j;
        if (j && rnd() < 0.3) break;
        c.fillStyle = a;
        c.fillRect(x, y0, w, bh - 1);
        c.fillStyle = lab;
        c.fillRect(x + 1, y0 + bh * 0.3, w - 2, bh * 0.28);
        c.fillStyle = b;
        c.fillRect(x + 2 * k, y0 + bh * 0.36, w * 0.3, bh * 0.16);
        gloss(c, x, y0, w, bh - 1, 0.8);
      }
      break;
    }
    case 'oil': {
      // jerry-can style bottle with a handle and spout
      c.fillStyle = a;
      c.fillRect(x, top + h * 0.18, w, h * 0.82);
      c.fillRect(x + w * 0.55, top + h * 0.04, w * 0.3, h * 0.16);
      c.fillStyle = b;
      c.fillRect(x + w * 0.62, top, w * 0.18, h * 0.06);
      c.fillStyle = lab;
      c.fillRect(x + 1, top + h * 0.42, w - 2, h * 0.32);
      marks(c, x + 3 * k, top + h * 0.48, w - 6 * k, 3, '#222', k);
      gloss(c, x, top + h * 0.18, w, h * 0.82, 1);
      break;
    }
    case 'parts': {
      if (rnd() < 0.35) {
        // tyre on its tread
        c.fillStyle = '#18191b';
        c.fillRect(x, top, w, h);
        c.fillStyle = '#2b2d31';
        for (let i = 0; i < h; i += 4 * k) c.fillRect(x + 1, top + i, w - 2, 1.5 * k);
        gloss(c, x, top, w, h, 0.7);
      } else {
        c.fillStyle = a;
        c.fillRect(x, top, w, h);
        c.fillStyle = lab;
        c.fillRect(x + 2 * k, top + h * 0.25, w - 4 * k, h * 0.3);
        marks(c, x + 4 * k, top + h * 0.3, w - 8 * k, 2, b, k);
        gloss(c, x, top, w, h, 0.9);
      }
      break;
    }
    case 'bento': {
      // lidded trays: dark base, clear lid with food colours
      c.fillStyle = '#1d1e21';
      c.fillRect(x, base - h * 0.35, w, h * 0.35);
      c.fillStyle = a === '#2b2d31' ? '#e8e2d0' : a;
      c.fillRect(x + 2 * k, base - h * 0.6, w * 0.45, h * 0.3);
      c.fillStyle = b;
      c.fillRect(x + w * 0.52, base - h * 0.6, w * 0.4, h * 0.3);
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.fillRect(x, base - h * 0.68, w, h * 0.1);
      c.fillStyle = '#ffd23f';
      c.fillRect(x + w * 0.6, base - h * 0.32, w * 0.3, h * 0.12);
      break;
    }
    default: {
      // printed carton
      c.fillStyle = a;
      c.fillRect(x, top, w, h);
      c.fillStyle = b;
      c.fillRect(x, top + h * 0.55, w, h * 0.2);
      c.fillStyle = lab;
      c.beginPath();
      c.arc(x + w * 0.5, top + h * 0.3, Math.min(w, h) * 0.18, 0, Math.PI * 2);
      c.fill();
      marks(c, x + 3 * k, top + h * 0.82, w - 6 * k, 2, lab, k);
      gloss(c, x, top, w, h, 1);
    }
  }
}

// item width / height ranges in cell pixels (80 px = the strip height)
const SIZE = {
  snack: [20, 32, 36, 60], box: [16, 30, 30, 60], drink: [11, 15, 52, 68], cup: [22, 28, 26, 36], book: [22, 28, 56, 70],
  ammo: [24, 34, 34, 54], oil: [18, 26, 38, 56], parts: [22, 34, 30, 60], bento: [34, 44, 22, 30],
};

/**
 * drawGoods(c2d, X, Y, W, H, kind, seed) — paint a shelf strip into the rect. Deterministic for
 * (kind, seed).
 */
export function drawGoods(c, X, Y, W, H, kind, seed) {
  let s = ((seed + 1) * 2654435761 + kind.charCodeAt(0) * 40503 + kind.length * 977) >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
  const k = H / 80;
  const pal = PAL[kind] || PAL.box;
  const labs = LABEL[kind] || ['#ffffff', '#fdfdf8', '#151517'];
  const sz = SIZE[kind] || SIZE.box;
  c.save();
  c.beginPath();
  c.rect(X, Y, W, H);
  c.clip();
  c.fillStyle = BACK[kind] || '#d5d8db';
  c.fillRect(X, Y, W, H);
  const base = Y + H - 9 * k;
  let x = X + 1;
  while (x < X + W - 6 * k) {
    const w = (sz[0] + rnd() * (sz[1] - sz[0])) * k;
    const h = Math.min(H - 12 * k, (sz[2] + rnd() * (sz[3] - sz[2])) * k);
    const a = pal[Math.floor(rnd() * pal.length)];
    let b = pal[Math.floor(rnd() * pal.length)];
    if (b === a) b = labs[labs.length - 1];
    const lab = labs[Math.floor(rnd() * labs.length)];
    // a run of identical facings, sometimes a gap (sold out)
    const n = 1 + Math.floor(rnd() * (kind === 'drink' ? 4 : 3));
    for (let i = 0; i < n && x + w < X + W - 1; i++) {
      item(c, kind, x, base, w, h, a, b, lab, rnd, k);
      x += w + (kind === 'drink' ? 2 : 1.5) * k;
    }
    x += (rnd() < 0.08 ? 14 : 2) * k;
  }
  // price rail with tags
  c.fillStyle = kind === 'ammo' || kind === 'parts' ? '#1d1f23' : '#f4f5f6';
  c.fillRect(X, base, W, Y + H - base);
  c.fillStyle = 'rgba(0,0,0,0.25)';
  c.fillRect(X, base, W, 1.2 * k);
  for (let tx = X + 6 * k; tx < X + W - 14 * k; tx += (34 + rnd() * 18) * k) {
    c.fillStyle = rnd() < 0.25 ? '#ffd23f' : '#ffffff';
    c.fillRect(tx, base + 2 * k, 13 * k, 6 * k);
    c.fillStyle = rnd() < 0.3 ? '#e53935' : '#222222';
    c.fillRect(tx + 2 * k, base + 4 * k, 8 * k, 1.6 * k);
  }
  // shadow under the shelf above
  const g = c.createLinearGradient(0, Y, 0, Y + H * 0.4);
  g.addColorStop(0, 'rgba(0,0,0,0.42)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(X, Y, W, H * 0.4);
  c.restore();
}
