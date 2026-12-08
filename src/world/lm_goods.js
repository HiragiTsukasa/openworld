// MUGEN CITY — landmarks: procedural shelf goods. `drawGoods` paints one sign-atlas cell with a
// front view of a stocked shelf level (bags, boxes, bottles, cups, magazines, ammo, oil cans,
// parts) with facings, labels, a price rail and the shadow of the shelf above. Shelves and
// fridges show these strips as one quad per ~0.9 m instead of a box per product.
// Fictional packaging only: abstract marks, no real brands.

export const GOODS_KINDS = ['snack', 'box', 'drink', 'cup', 'book', 'ammo', 'oil', 'parts', 'bento', 'slots', 'arms', 'rifles', 'tools'];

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
  if (kind === 'slots') return drawSlots(c, X, Y, W, H, seed);
  if (kind === 'arms') return drawArms(c, X, Y, W, H, seed);
  if (kind === 'rifles') return drawRifles(c, X, Y, W, H, seed);
  if (kind === 'tools') return drawTools(c, X, Y, W, H, seed);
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

// slot-machine faces: four square screens per cell (each machine uses a quarter of the uv rect)
const SLOT_BG = ['#3a0d5c', '#0d2a5c', '#5c0d24', '#0d4a3a', '#4a3a0d'];
const SLOT_TITLE = ['#ffd23f', '#2de2e6', '#ff3d71', '#ffffff'];
const SLOT_NAMES = ['ムゲン', 'BIG7', '福の神', 'ネオン', 'JACKPOT'];
const SYMS = ['7', 'BAR', 'bell', 'cherry', 'star', 'gem'];

function symbol(c, kind, x, y, s) {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  switch (kind) {
    case '7':
      c.fillStyle = '#e53935';
      c.font = 'bold ' + Math.round(s * 0.9) + 'px sans-serif';
      c.fillText('7', x, y + s * 0.04);
      break;
    case 'BAR':
      c.fillStyle = '#151517';
      c.fillRect(x - s * 0.4, y - s * 0.16, s * 0.8, s * 0.32);
      c.fillStyle = '#ffffff';
      c.font = 'bold ' + Math.round(s * 0.24) + 'px sans-serif';
      c.fillText('BAR', x, y + 1);
      break;
    case 'bell':
      c.fillStyle = '#ffd23f';
      c.beginPath();
      c.moveTo(x - s * 0.34, y + s * 0.26);
      c.quadraticCurveTo(x - s * 0.3, y - s * 0.36, x, y - s * 0.36);
      c.quadraticCurveTo(x + s * 0.3, y - s * 0.36, x + s * 0.34, y + s * 0.26);
      c.fill();
      c.fillRect(x - s * 0.06, y + s * 0.22, s * 0.12, s * 0.12);
      break;
    case 'cherry':
      c.strokeStyle = '#2e7d32';
      c.lineWidth = Math.max(1, s * 0.06);
      c.beginPath();
      c.moveTo(x - s * 0.18, y + s * 0.08);
      c.lineTo(x + s * 0.06, y - s * 0.34);
      c.lineTo(x + s * 0.2, y + s * 0.1);
      c.stroke();
      c.fillStyle = '#d81b60';
      c.beginPath();
      c.arc(x - s * 0.18, y + s * 0.18, s * 0.17, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(x + s * 0.2, y + s * 0.2, s * 0.17, 0, Math.PI * 2);
      c.fill();
      break;
    case 'star': {
      c.fillStyle = '#2de2e6';
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? s * 0.16 : s * 0.38;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      c.fill();
      break;
    }
    default:
      c.fillStyle = '#8e24aa';
      c.beginPath();
      c.moveTo(x, y - s * 0.36);
      c.lineTo(x + s * 0.32, y - s * 0.08);
      c.lineTo(x, y + s * 0.36);
      c.lineTo(x - s * 0.32, y - s * 0.08);
      c.fill();
  }
}

function drawSlots(c, X, Y, W, H, seed) {
  let s = ((seed + 7) * 2246822519) >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
  c.save();
  c.beginPath();
  c.rect(X, Y, W, H);
  c.clip();
  const q = W / 4;
  for (let i = 0; i < 4; i++) {
    const x0 = X + i * q;
    const bg = SLOT_BG[Math.floor(rnd() * SLOT_BG.length)];
    const g = c.createLinearGradient(0, Y, 0, Y + H);
    g.addColorStop(0, bg);
    g.addColorStop(1, '#05040a');
    c.fillStyle = g;
    c.fillRect(x0, Y, q, H);
    // title
    c.fillStyle = SLOT_TITLE[Math.floor(rnd() * SLOT_TITLE.length)];
    c.font = 'bold ' + Math.round(H * 0.15) + 'px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(SLOT_NAMES[Math.floor(rnd() * SLOT_NAMES.length)], x0 + q * 0.5, Y + H * 0.13);
    // reel window: three reels behind a gold frame
    const rx = x0 + q * 0.08;
    const ry = Y + H * 0.27;
    const rw = q * 0.84;
    const rh = H * 0.48;
    c.fillStyle = '#c9a24a';
    c.fillRect(rx - 2, ry - 2, rw + 4, rh + 4);
    for (let k = 0; k < 3; k++) {
      const cx = rx + (k + 0.5) * (rw / 3);
      const rg = c.createLinearGradient(0, ry, 0, ry + rh);
      rg.addColorStop(0, '#9a9a9a');
      rg.addColorStop(0.5, '#ffffff');
      rg.addColorStop(1, '#9a9a9a');
      c.fillStyle = rg;
      c.fillRect(rx + k * (rw / 3) + 0.5, ry, rw / 3 - 1, rh);
      symbol(c, SYMS[Math.floor(rnd() * SYMS.length)], cx, ry + rh * 0.5, Math.min(rw / 3, rh) * 0.9);
    }
    // payline + credit meter
    c.fillStyle = 'rgba(255,61,113,0.8)';
    c.fillRect(rx, ry + rh * 0.5 - 0.6, rw, 1.2);
    c.fillStyle = '#111111';
    c.fillRect(x0 + q * 0.12, Y + H * 0.8, q * 0.76, H * 0.12);
    c.fillStyle = '#ff5252';
    c.font = 'bold ' + Math.round(H * 0.1) + 'px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(100 + Math.floor(rnd() * 9900)), x0 + q * 0.5, Y + H * 0.865);
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 1;
    c.strokeRect(x0 + 0.5, Y + 0.5, q - 1, H - 1);
  }
  c.restore();
}

// gun shop: 'arms' = showcase bed seen from above (pistols, knives, magazines, scopes on felt),
// 'rifles' = long guns standing side by side in a wall rack (front view)
function xs(seed) {
  let s = ((seed + 3) * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
const METAL = ['#1b1c1f', '#2a2c30', '#3a3d42', '#55585e', '#8a8d92'];
const GRIP = ['#1b1c1f', '#4a3424', '#6b4a30', '#3a3d42', '#5a5a3a'];

function pistol(c, x, y, s, rot, metal, grip) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.fillStyle = metal;
  c.fillRect(-s * 0.5, -s * 0.16, s, s * 0.2); // slide
  c.fillStyle = 'rgba(255,255,255,0.18)';
  c.fillRect(-s * 0.5, -s * 0.16, s, s * 0.05);
  c.fillStyle = metal;
  c.fillRect(-s * 0.18, 0.02 * s, s * 0.34, s * 0.06); // frame
  c.beginPath();
  c.arc(-s * 0.02, s * 0.12, s * 0.07, 0, Math.PI); // trigger guard
  c.lineWidth = Math.max(1, s * 0.03);
  c.strokeStyle = metal;
  c.stroke();
  c.fillStyle = grip;
  c.beginPath();
  c.moveTo(s * 0.12, s * 0.04);
  c.lineTo(s * 0.34, s * 0.04);
  c.lineTo(s * 0.42, s * 0.42);
  c.lineTo(s * 0.22, s * 0.44);
  c.fill();
  c.restore();
}
function knife(c, x, y, s, rot) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.fillStyle = '#c9ced3';
  c.beginPath();
  c.moveTo(-s * 0.55, 0);
  c.lineTo(0, -s * 0.07);
  c.lineTo(0, s * 0.05);
  c.fill();
  c.fillStyle = '#2a2c30';
  c.fillRect(0, -s * 0.06, s * 0.4, s * 0.11);
  c.fillStyle = '#8a8d92';
  c.fillRect(-s * 0.02, -s * 0.09, s * 0.04, s * 0.17);
  c.restore();
}
function mag(c, x, y, s, rot, metal) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.fillStyle = metal;
  c.fillRect(-s * 0.08, -s * 0.22, s * 0.16, s * 0.44);
  c.fillStyle = '#c9a24a';
  c.fillRect(-s * 0.05, -s * 0.26, s * 0.1, s * 0.05);
  c.restore();
}
function tag(c, x, y, k) {
  c.fillStyle = '#ffffff';
  c.fillRect(x, y, 12 * k, 6 * k);
  c.fillStyle = '#c0392b';
  c.fillRect(x + 2 * k, y + 2.2 * k, 8 * k, 1.6 * k);
}

function drawArms(c, X, Y, W, H, seed) {
  const rnd = xs(seed);
  const k = H / 80;
  c.save();
  c.beginPath();
  c.rect(X, Y, W, H);
  c.clip();
  const felt = ['#3d4a2e', '#4a1f24', '#1f2a44', '#2b2d31'][Math.floor(rnd() * 4)];
  c.fillStyle = felt;
  c.fillRect(X, Y, W, H);
  // felt texture speckle
  c.fillStyle = 'rgba(255,255,255,0.04)';
  for (let i = 0; i < 160; i++) c.fillRect(X + rnd() * W, Y + rnd() * H, 1.2, 1.2);
  let x = X + 18 * k;
  while (x < X + W - 18 * k) {
    const r = rnd();
    const y = Y + H * (0.42 + rnd() * 0.16);
    const m = METAL[Math.floor(rnd() * METAL.length)];
    if (r < 0.55) {
      pistol(c, x, y, 40 * k, (rnd() - 0.5) * 0.5, m, GRIP[Math.floor(rnd() * GRIP.length)]);
      tag(c, x - 6 * k, Y + H - 12 * k, k);
      x += 52 * k;
    } else if (r < 0.8) {
      knife(c, x, y, 44 * k, (rnd() - 0.5) * 0.4);
      x += 30 * k;
    } else {
      mag(c, x, y, 40 * k, 0.2, m);
      mag(c, x + 10 * k, y, 40 * k, 0.2, m);
      x += 30 * k;
    }
  }
  // glass reflection streak
  const g = c.createLinearGradient(X, Y, X + W * 0.3, Y + H);
  g.addColorStop(0, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.5, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(X, Y, W, H);
  c.restore();
}

function drawRifles(c, X, Y, W, H, seed) {
  const rnd = xs(seed + 11);
  const k = H / 80;
  c.save();
  c.beginPath();
  c.rect(X, Y, W, H);
  c.clip();
  // pegboard back
  c.fillStyle = '#4a3424';
  c.fillRect(X, Y, W, H);
  c.fillStyle = 'rgba(0,0,0,0.25)';
  for (let yy = Y + 4 * k; yy < Y + H; yy += 8 * k) for (let xx = X + 4 * k; xx < X + W; xx += 8 * k) c.fillRect(xx, yy, 1.4 * k, 1.4 * k);
  // rail
  c.fillStyle = '#1b1c1f';
  c.fillRect(X, Y + H * 0.12, W, 2.5 * k);
  c.fillRect(X, Y + H * 0.86, W, 3 * k);
  // long guns standing (stock at the bottom), 18 px apart
  for (let x = X + 8 * k; x < X + W - 6 * k; x += (16 + rnd() * 5) * k) {
    const m = METAL[Math.floor(rnd() * 3)];
    const wood = rnd() < 0.4;
    const st = wood ? GRIP[1 + Math.floor(rnd() * 2)] : m;
    const bw = 2.2 * k;
    // barrel
    c.fillStyle = m;
    c.fillRect(x - bw * 0.5, Y + H * 0.06, bw, H * 0.5);
    // receiver / handguard
    c.fillStyle = wood ? st : m;
    c.fillRect(x - 3 * k, Y + H * 0.36, 6 * k, H * 0.26);
    c.fillStyle = m;
    c.fillRect(x - 3.4 * k, Y + H * 0.56, 6.8 * k, H * 0.12);
    // magazine (side) or none
    if (!wood && rnd() < 0.7) {
      c.fillStyle = '#1b1c1f';
      c.fillRect(x + 3 * k, Y + H * 0.58, 4 * k, H * 0.1);
    }
    // scope
    if (rnd() < 0.3) {
      c.fillStyle = '#111214';
      c.fillRect(x - 5.5 * k, Y + H * 0.42, 3 * k, H * 0.14);
    }
    // stock
    c.fillStyle = st;
    c.beginPath();
    c.moveTo(x - 3 * k, Y + H * 0.68);
    c.lineTo(x + 3 * k, Y + H * 0.68);
    c.lineTo(x + 4.5 * k, Y + H * 0.95);
    c.lineTo(x - 4.5 * k, Y + H * 0.95);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.15)';
    c.fillRect(x - 3 * k, Y + H * 0.36, 1.2 * k, H * 0.58);
  }
  c.restore();
}

// garage: 'tools' = hardboard pegboard with hand tools hung on it (front view, shadow-board style)
function hang(c, x, y, k, kind, rnd, sh, bg) {
  const steel = sh || ['#9aa1a8', '#b9bec4', '#7d848b'][Math.floor(rnd() * 3)];
  const grip = sh || ['#c0392b', '#1f5fb8', '#f08a24', '#1b1c1f', '#2e8b57'][Math.floor(rnd() * 5)];
  const wood = sh || '#8a5a30';
  const dark = sh || '#3a3d42';
  const board = sh || bg;
  const hi = sh || 'rgba(255,255,255,0.25)';
  c.fillStyle = sh || '#2a2c30';
  c.fillRect(x - 1.2 * k, y - 3 * k, 2.4 * k, 4 * k); // peg
  if (kind === 0) {
    // spanner
    const L = (34 + rnd() * 18) * k;
    c.fillStyle = steel;
    c.fillRect(x - 2.2 * k, y, 4.4 * k, L);
    c.beginPath();
    c.arc(x, y + 2 * k, 5 * k, 0, Math.PI * 2);
    c.arc(x, y + L, 4.5 * k, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = board;
    c.fillRect(x - 1.6 * k, y + L, 3.2 * k, 5 * k);
    return 12 * k;
  }
  if (kind === 1) {
    // screwdriver
    const L = (22 + rnd() * 10) * k;
    c.fillStyle = grip;
    c.fillRect(x - 3 * k, y, 6 * k, 16 * k);
    c.fillStyle = hi;
    c.fillRect(x - 2 * k, y + 1 * k, 1.2 * k, 14 * k);
    c.fillStyle = steel;
    c.fillRect(x - 0.9 * k, y + 16 * k, 1.8 * k, L);
    return 9 * k;
  }
  if (kind === 2) {
    // hammer
    c.fillStyle = wood;
    c.fillRect(x - 2 * k, y + 4 * k, 4 * k, 40 * k);
    c.fillStyle = dark;
    c.fillRect(x - 9 * k, y, 18 * k, 7 * k);
    return 22 * k;
  }
  if (kind === 3) {
    // pliers
    c.strokeStyle = steel;
    c.lineWidth = 2.6 * k;
    c.beginPath();
    c.moveTo(x - 1 * k, y);
    c.lineTo(x, y + 12 * k);
    c.moveTo(x + 1 * k, y);
    c.lineTo(x, y + 12 * k);
    c.stroke();
    c.strokeStyle = grip;
    c.lineWidth = 3.4 * k;
    c.beginPath();
    c.moveTo(x, y + 13 * k);
    c.lineTo(x - 5 * k, y + 36 * k);
    c.moveTo(x, y + 13 * k);
    c.lineTo(x + 5 * k, y + 36 * k);
    c.stroke();
    return 16 * k;
  }
  // coil of hose / cable
  c.strokeStyle = grip;
  c.lineWidth = 2.4 * k;
  for (let i = 0; i < 3; i++) {
    c.beginPath();
    c.ellipse(x, y + 16 * k, (11 - i * 1.5) * k, (14 - i) * k, 0, 0, Math.PI * 2);
    c.stroke();
  }
  return 26 * k;
}

function drawTools(c, X, Y, W, H, seed) {
  const rnd = xs(seed + 29);
  const k = H / 80;
  c.save();
  c.beginPath();
  c.rect(X, Y, W, H);
  c.clip();
  const bg = ['#c8b48a', '#9aa3a8', '#4a4d52'][seed % 3];
  c.fillStyle = bg;
  c.fillRect(X, Y, W, H);
  c.fillStyle = 'rgba(0,0,0,0.28)';
  for (let yy = Y + 3 * k; yy < Y + H; yy += 6 * k) for (let xx = X + 3 * k; xx < X + W; xx += 6 * k) c.fillRect(xx, yy, 1.2 * k, 1.2 * k);
  // frame
  c.fillStyle = '#2a2c30';
  c.fillRect(X, Y, W, 2 * k);
  c.fillRect(X, Y + H - 2 * k, W, 2 * k);
  let x = X + 10 * k;
  while (x < X + W - 14 * k) {
    const kind = Math.floor(rnd() * 5);
    const y = Y + (8 + rnd() * 8) * k;
    // drop shadow (same silhouette, offset), then the tool
    const sd = Math.floor(x * 7 + seed);
    c.save();
    c.globalAlpha = 0.3;
    hang(c, x + 1.8 * k, y + 1.8 * k, k, kind, xs(sd), '#000');
    c.restore();
    x += hang(c, x, y, k, kind, xs(sd), null, bg) + (3 + rnd() * 5) * k;
  }
  c.restore();
}

