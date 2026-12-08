// MUGEN CITY — photo mode art (module `sandbox`): colour-grade presets for G.renderer.post,
// procedural frames, stickers and the film date stamp. Everything is drawn with Canvas 2D so the
// same code paints the live preview overlay and the captured image (any resolution).
//
//   FILTERS [{id, name, post:{...}, swatch:[c0, c1]}]      post keys of G.renderer.post
//   FRAMES  [{id, name}]   drawFrame(ctx, w, h, id, info)
//   STICKERS [{id, name}]  drawSticker(ctx, w, h, s)  s = {id, x, y (0..1), size (fraction of w), rot}
//   drawDecor(ctx, w, h, look) — frame + stickers + date stamp in one call
//   stickerHit(stickers, w, h, px, py) → index | -1

export const FILTERS = [
  { id: 'none', name: 'なし', post: {}, swatch: ['#5b6b7c', '#c8d3dc'] },
  { id: 'film', name: 'フィルム', post: { saturation: 0.9, contrast: 1.1, tint: 0xfff0dc, grain: 0.34, vignette: 0.4, exposure: 1.02 }, swatch: ['#6b5a46', '#f1d7b0'] },
  { id: 'noir', name: 'ノワール', post: { saturation: 0, contrast: 1.4, grain: 0.42, vignette: 0.62, exposure: 1.06 }, swatch: ['#111', '#e6e6e6'] },
  { id: 'vivid', name: 'ビビッド', post: { saturation: 1.48, contrast: 1.12, sharpen: 0.35 }, swatch: ['#0aa6ff', '#ff3d71'] },
  { id: 'sunset', name: 'サンセット', post: { saturation: 1.18, tint: 0xffc390, exposure: 1.06, bloomStrength: 0.9, vignette: 0.34 }, swatch: ['#ff7a45', '#ffd23f'] },
  { id: 'neon', name: 'ネオン', post: { saturation: 1.4, tint: 0xe6c8ff, contrast: 1.12, bloomStrength: 1.3, bloomThreshold: 0.7, vignette: 0.44 }, swatch: ['#7b5cff', '#2de2e6'] },
  { id: 'vintage', name: 'ヴィンテージ', post: { saturation: 0.58, tint: 0xf6dcae, contrast: 0.9, grain: 0.4, vignette: 0.6, exposure: 1.04 }, swatch: ['#8a6d4a', '#e9d3a7'] },
  { id: 'cool', name: 'クール', post: { saturation: 0.88, tint: 0xc8ecff, contrast: 1.06, vignette: 0.3 }, swatch: ['#1f4a6b', '#9fe3ff'] },
];

export const FRAMES = [
  { id: 'none', name: 'なし' },
  { id: 'film', name: 'フィルム' },
  { id: 'polaroid', name: 'インスタント' },
  { id: 'cinema', name: 'シネマ' },
  { id: 'neon', name: 'ネオン' },
  { id: 'washi', name: '和紙' },
  { id: 'magazine', name: '雑誌' },
];

export const STICKERS = [
  { id: 'star', name: '最高!' },
  { id: 'heart', name: 'ハート' },
  { id: 'bubble', name: 'ふきだし' },
  { id: 'logo', name: 'ロゴ' },
  { id: 'sparkle', name: 'キラキラ' },
  { id: 'cat', name: 'ねこ' },
  { id: 'shades', name: 'サングラス' },
  { id: 'bae', name: '映え' },
];

const FONT = '"Hiragino Sans","Noto Sans JP","Noto Sans CJK JP","Yu Gothic",system-ui,sans-serif';
const SERIF = '"Hiragino Mincho ProN","Noto Serif JP","Noto Serif CJK JP","Yu Mincho",serif';

/** deterministic pseudo random in [0,1) for texture speckles (same look in preview and capture) */
function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

// ---- frames ------------------------------------------------------------------------------------------

/** drawFrame(ctx, w, h, id, info {caption, number}) — paints the border over the image */
export function drawFrame(g, w, h, id, info) {
  const u = w / 100; // 1 % of the width
  const caption = (info && info.caption) || '無限島';
  g.save();
  switch (id) {
    case 'film': {
      const bw = u * 3.2;
      const band = u * 7.5;
      g.fillStyle = '#0c0b0a';
      g.fillRect(0, 0, w, band);
      g.fillRect(0, h - band, w, band);
      g.fillRect(0, 0, bw, h);
      g.fillRect(w - bw, 0, bw, h);
      // sprocket holes
      g.fillStyle = 'rgba(236,228,214,0.92)';
      const hw = u * 3.4;
      const hh = u * 2.3;
      for (let x = u * 2.2; x < w - hw; x += u * 6.6) {
        roundRect(g, x, band * 0.22, hw, hh, u * 0.6);
        g.fill();
        roundRect(g, x, h - band * 0.22 - hh, hw, hh, u * 0.6);
        g.fill();
      }
      g.fillStyle = '#ff9a3c';
      g.font = '800 ' + (u * 2.4).toFixed(1) + 'px ' + FONT;
      g.textBaseline = 'middle';
      g.fillText('MUGEN 400', u * 4, band * 0.78);
      g.textAlign = 'right';
      g.fillText(String((info && info.number) || 1).padStart(2, '0') + 'A  ▶', w - u * 4, h - band * 0.78);
      break;
    }
    case 'polaroid': {
      const side = u * 5;
      const bottom = u * 24;
      const r = prng(7);
      g.fillStyle = '#f7f4ee';
      g.fillRect(0, 0, w, side);
      g.fillRect(0, 0, side, h);
      g.fillRect(w - side, 0, side, h);
      g.fillRect(0, h - bottom, w, bottom);
      // subtle paper speckle
      g.fillStyle = 'rgba(120,110,95,0.07)';
      for (let i = 0; i < 160; i++) g.fillRect(r() * w, h - bottom + r() * bottom, u * 0.3, u * 0.3);
      // inner shadow line
      g.strokeStyle = 'rgba(0,0,0,0.12)';
      g.lineWidth = Math.max(1, u * 0.2);
      g.strokeRect(side, side, w - side * 2, h - side - bottom);
      g.fillStyle = '#2b2b33';
      g.font = '600 ' + (u * 6).toFixed(1) + 'px ' + SERIF;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(caption, w / 2, h - bottom * 0.52);
      g.fillStyle = '#9a9aa6';
      g.font = '500 ' + (u * 2.6).toFixed(1) + 'px ' + FONT;
      g.fillText((info && info.sub) || 'MUGEN CITY', w / 2, h - bottom * 0.22);
      break;
    }
    case 'cinema': {
      const winH = Math.min(h, w / 0.8);
      const bar = Math.max(0, (h - winH) / 2);
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, bar);
      g.fillRect(0, h - bar, w, bar);
      if (bar > u * 6) {
        g.fillStyle = 'rgba(255,255,255,0.86)';
        g.font = '300 ' + (u * 3).toFixed(1) + 'px ' + FONT;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('M U G E N   C I T Y', w / 2, bar / 2);
        g.fillStyle = 'rgba(255,255,255,0.7)';
        g.font = '500 ' + (u * 3.4).toFixed(1) + 'px ' + FONT;
        g.fillText('「' + caption + '」', w / 2, h - bar / 2);
      }
      break;
    }
    case 'neon': {
      const m = u * 4;
      g.lineJoin = 'round';
      for (const [col, off] of [['#FF3D71', 0], ['#2DE2E6', u * 1.6]]) {
        g.strokeStyle = col;
        g.shadowColor = col;
        g.shadowBlur = u * 3;
        g.lineWidth = u * 0.9;
        roundRect(g, m + off, m + off, w - (m + off) * 2, h - (m + off) * 2, u * 5);
        g.stroke();
        g.shadowBlur = u * 1.2;
        g.strokeStyle = '#fff';
        g.lineWidth = u * 0.28;
        g.stroke();
      }
      g.shadowColor = '#FF3D71';
      g.shadowBlur = u * 3;
      g.fillStyle = '#ffe3ec';
      g.font = 'italic 900 ' + (u * 8).toFixed(1) + 'px ' + FONT;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillText('MUGEN', w / 2, h - m - u * 6);
      g.shadowColor = '#2DE2E6';
      g.fillStyle = '#dffcff';
      g.font = '800 ' + (u * 3.2).toFixed(1) + 'px ' + FONT;
      g.fillText('無 限 島  ナ イ ト', w / 2, h - m - u * 2.4);
      break;
    }
    case 'washi': {
      const bw = u * 6;
      const r = prng(11);
      g.fillStyle = '#efe6d2';
      g.fillRect(0, 0, w, bw);
      g.fillRect(0, h - bw * 2.2, w, bw * 2.2);
      g.fillRect(0, 0, bw, h);
      g.fillRect(w - bw, 0, bw, h);
      // fibres
      g.strokeStyle = 'rgba(150,120,80,0.16)';
      g.lineWidth = Math.max(1, u * 0.15);
      for (let i = 0; i < 220; i++) {
        const onBottom = r() < 0.45;
        const x = r() * w;
        const y = onBottom ? h - r() * bw * 2.2 : r() < 0.5 ? r() * bw : r() * h;
        if (!onBottom && x > bw && x < w - bw && y > bw) continue;
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + (r() - 0.5) * u * 4, y + (r() - 0.5) * u * 2, x + (r() - 0.5) * u * 6, y + (r() - 0.5) * u * 3);
        g.stroke();
      }
      g.strokeStyle = 'rgba(60,40,20,0.35)';
      g.lineWidth = Math.max(1, u * 0.25);
      g.strokeRect(bw, bw, w - bw * 2, h - bw * 3.2);
      // caption brushed + red hanko
      g.fillStyle = '#2a2018';
      g.font = '600 ' + (u * 5.4).toFixed(1) + 'px ' + SERIF;
      g.textBaseline = 'middle';
      g.fillText(caption, bw * 1.2, h - bw * 1.1);
      const hs = u * 10;
      const hx = w - bw - hs - u;
      const hy = h - bw * 1.1 - hs / 2;
      g.fillStyle = 'rgba(196,30,40,0.9)';
      roundRect(g, hx, hy, hs, hs, u * 1.4);
      g.fill();
      g.fillStyle = '#efe6d2';
      g.font = '800 ' + (u * 4).toFixed(1) + 'px ' + SERIF;
      g.textAlign = 'center';
      g.fillText('無', hx + hs / 2, hy + hs * 0.3);
      g.fillText('限', hx + hs / 2, hy + hs * 0.72);
      break;
    }
    case 'magazine': {
      const grad = g.createLinearGradient(0, 0, 0, h * 0.3);
      grad.addColorStop(0, 'rgba(0,0,0,0.45)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h * 0.3);
      const grad2 = g.createLinearGradient(0, h * 0.72, 0, h);
      grad2.addColorStop(0, 'rgba(0,0,0,0)');
      grad2.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = grad2;
      g.fillRect(0, h * 0.72, w, h * 0.28);
      g.fillStyle = '#fff';
      g.textBaseline = 'alphabetic';
      g.font = '900 ' + (u * 21).toFixed(1) + 'px ' + SERIF;
      g.fillText('MUGEN', u * 5, u * 22);
      g.fillStyle = '#FF3D71';
      g.font = '800 ' + (u * 3.2).toFixed(1) + 'px ' + FONT;
      g.fillText('無限島 いちばん映える場所 特集', u * 5.5, u * 28);
      g.fillStyle = '#fff';
      g.font = '900 ' + (u * 6.4).toFixed(1) + 'px ' + FONT;
      g.fillText(caption, u * 5, h - u * 15);
      g.font = '600 ' + (u * 3).toFixed(1) + 'px ' + FONT;
      g.fillStyle = 'rgba(255,255,255,0.86)';
      g.fillText('今いちばん熱い街、ムゲンシティを歩く', u * 5, h - u * 9.5);
      g.fillStyle = '#FFD23F';
      g.font = '800 ' + (u * 3).toFixed(1) + 'px ' + FONT;
      g.textAlign = 'right';
      g.fillText('¥680', w - u * 5, h - u * 4.5);
      // barcode
      g.fillStyle = '#fff';
      const bx = w - u * 22;
      const by = h - u * 13.5;
      g.fillRect(bx - u, by - u, u * 18, u * 7.5);
      g.fillStyle = '#111';
      const r = prng(5);
      for (let x = 0; x < u * 16; ) {
        const bwid = u * (0.25 + r() * 0.6);
        g.fillRect(bx + x, by, bwid, u * 5.5);
        x += bwid + u * (0.2 + r() * 0.5);
      }
      break;
    }
    default:
      break;
  }
  g.restore();
}

// ---- stickers ---------------------------------------------------------------------------------------

function star(g, cx, cy, r0, r1, n) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 ? r1 : r0;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.closePath();
}

/** drawSticker(ctx, w, h, s) — s = {id, x, y (0..1), size (fraction of the width), rot (rad)} */
export function drawSticker(g, w, h, s) {
  const S = Math.max(8, (s.size || 0.26) * w);
  g.save();
  g.translate((s.x || 0.5) * w, (s.y || 0.5) * h);
  g.rotate(s.rot || 0);
  g.lineJoin = 'round';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const outline = (lw) => {
    g.lineWidth = lw;
    g.strokeStyle = '#fff';
    g.stroke();
  };
  g.shadowColor = 'rgba(0,0,0,0.35)';
  g.shadowBlur = S * 0.06;
  g.shadowOffsetY = S * 0.02;
  switch (s.id) {
    case 'star': {
      star(g, 0, 0, S * 0.5, S * 0.3, 12);
      g.fillStyle = '#FFD23F';
      g.fill();
      outline(S * 0.05);
      g.shadowBlur = 0;
      g.fillStyle = '#FF3D71';
      g.font = '900 ' + (S * 0.24).toFixed(1) + 'px ' + FONT;
      g.fillText('最高!', 0, S * 0.02);
      break;
    }
    case 'heart': {
      const k = S * 0.5;
      g.beginPath();
      g.moveTo(0, k * 0.85);
      g.bezierCurveTo(-k * 1.25, k * 0.05, -k * 0.75, -k * 0.95, 0, -k * 0.4);
      g.bezierCurveTo(k * 0.75, -k * 0.95, k * 1.25, k * 0.05, 0, k * 0.85);
      g.closePath();
      const gr = g.createLinearGradient(0, -k, 0, k);
      gr.addColorStop(0, '#ff6f96');
      gr.addColorStop(1, '#e0164f');
      g.fillStyle = gr;
      g.fill();
      outline(S * 0.05);
      g.shadowBlur = 0;
      g.fillStyle = 'rgba(255,255,255,0.7)';
      g.beginPath();
      g.ellipse(-k * 0.42, -k * 0.38, k * 0.16, k * 0.1, -0.6, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'bubble': {
      roundRect(g, -S * 0.55, -S * 0.3, S * 1.1, S * 0.5, S * 0.18);
      g.moveTo(-S * 0.18, S * 0.19);
      g.lineTo(-S * 0.32, S * 0.4);
      g.lineTo(-S * 0.02, S * 0.2);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = S * 0.035;
      g.strokeStyle = '#151824';
      g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = '#151824';
      g.font = '900 ' + (S * 0.22).toFixed(1) + 'px ' + FONT;
      g.fillText('ムゲン〜!', 0, -S * 0.05);
      break;
    }
    case 'logo': {
      roundRect(g, -S * 0.6, -S * 0.2, S * 1.2, S * 0.4, S * 0.08);
      const gr = g.createLinearGradient(-S * 0.6, 0, S * 0.6, 0);
      gr.addColorStop(0, '#FF3D71');
      gr.addColorStop(1, '#2DE2E6');
      g.fillStyle = gr;
      g.fill();
      outline(S * 0.03);
      g.shadowBlur = 0;
      g.fillStyle = '#fff';
      g.font = 'italic 900 ' + (S * 0.2).toFixed(1) + 'px ' + FONT;
      g.fillText('MUGEN CITY', 0, -S * 0.02);
      g.font = '800 ' + (S * 0.075).toFixed(1) + 'px ' + FONT;
      g.fillText('無 限 島', 0, S * 0.13);
      break;
    }
    case 'sparkle': {
      const pts = [[0, 0, 0.42], [0.34, -0.3, 0.2], [-0.32, 0.28, 0.16], [0.28, 0.34, 0.12]];
      for (const [x, y, r] of pts) {
        g.beginPath();
        const R = S * r;
        g.moveTo(x * S, y * S - R);
        g.quadraticCurveTo(x * S, y * S, x * S + R, y * S);
        g.quadraticCurveTo(x * S, y * S, x * S, y * S + R);
        g.quadraticCurveTo(x * S, y * S, x * S - R, y * S);
        g.quadraticCurveTo(x * S, y * S, x * S, y * S - R);
        g.fillStyle = '#eaffff';
        g.shadowColor = '#2DE2E6';
        g.shadowBlur = S * 0.12;
        g.fill();
      }
      break;
    }
    case 'cat': {
      const k = S * 0.42;
      g.beginPath();
      g.moveTo(-k * 0.95, -k * 0.2);
      g.lineTo(-k * 0.8, -k * 1.05);
      g.lineTo(-k * 0.3, -k * 0.62);
      g.quadraticCurveTo(0, -k * 0.72, k * 0.3, -k * 0.62);
      g.lineTo(k * 0.8, -k * 1.05);
      g.lineTo(k * 0.95, -k * 0.2);
      g.quadraticCurveTo(k * 1.05, k * 0.85, 0, k * 0.85);
      g.quadraticCurveTo(-k * 1.05, k * 0.85, -k * 0.95, -k * 0.2);
      g.closePath();
      g.fillStyle = '#ffb347';
      g.fill();
      outline(S * 0.045);
      g.shadowBlur = 0;
      g.fillStyle = '#2a1a10';
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.ellipse(sx * k * 0.38, -k * 0.05, k * 0.11, k * 0.17, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#ff6f96';
      g.beginPath();
      g.moveTo(-k * 0.09, k * 0.18);
      g.lineTo(k * 0.09, k * 0.18);
      g.lineTo(0, k * 0.3);
      g.fill();
      g.strokeStyle = '#2a1a10';
      g.lineWidth = S * 0.02;
      g.beginPath();
      g.moveTo(0, k * 0.3);
      g.quadraticCurveTo(-k * 0.12, k * 0.45, -k * 0.24, k * 0.36);
      g.moveTo(0, k * 0.3);
      g.quadraticCurveTo(k * 0.12, k * 0.45, k * 0.24, k * 0.36);
      for (const sx of [-1, 1]) {
        g.moveTo(sx * k * 0.5, k * 0.25);
        g.lineTo(sx * k * 1.05, k * 0.16);
        g.moveTo(sx * k * 0.5, k * 0.33);
        g.lineTo(sx * k * 1.02, k * 0.38);
      }
      g.stroke();
      break;
    }
    case 'shades': {
      const k = S * 0.5;
      g.fillStyle = '#121318';
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.moveTo(sx * k * 0.08, -k * 0.2);
        g.lineTo(sx * k * 0.92, -k * 0.24);
        g.quadraticCurveTo(sx * k * 0.95, k * 0.32, sx * k * 0.55, k * 0.3);
        g.quadraticCurveTo(sx * k * 0.12, k * 0.3, sx * k * 0.08, -k * 0.2);
        g.closePath();
        g.fill();
        outline(S * 0.025);
      }
      g.shadowBlur = 0;
      g.fillStyle = '#121318';
      g.fillRect(-k * 0.12, -k * 0.24, k * 0.24, k * 0.09);
      g.fillStyle = 'rgba(160,240,255,0.55)';
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.moveTo(sx * k * 0.3, -k * 0.12);
        g.lineTo(sx * k * 0.45, -k * 0.13);
        g.lineTo(sx * k * 0.28, k * 0.12);
        g.lineTo(sx * k * 0.18, k * 0.12);
        g.fill();
      }
      break;
    }
    case 'bae': {
      g.beginPath();
      g.arc(0, 0, S * 0.42, 0, Math.PI * 2);
      g.fillStyle = '#FF3D71';
      g.fill();
      outline(S * 0.05);
      g.shadowBlur = 0;
      g.strokeStyle = 'rgba(255,255,255,0.55)';
      g.lineWidth = S * 0.015;
      g.setLineDash([S * 0.04, S * 0.03]);
      g.beginPath();
      g.arc(0, 0, S * 0.34, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#fff';
      g.font = '900 ' + (S * 0.36).toFixed(1) + 'px ' + SERIF;
      g.fillText('映え', 0, S * 0.02);
      break;
    }
    default:
      break;
  }
  g.restore();
}

/** stickerHit(stickers, w, h, px, py) → index of the top sticker under (px, py) or -1 */
export function stickerHit(list, w, h, px, py) {
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    const r = (s.size || 0.26) * w * 0.55;
    const dx = px - s.x * w;
    const dy = py - s.y * h;
    if (dx * dx + dy * dy < r * r) return i;
  }
  return -1;
}

// ---- date stamp -------------------------------------------------------------------------------------

/** dateText(date) → "'26 12 08" */
export function dateText(d) {
  const dt = d instanceof Date ? d : new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return "'" + p2(dt.getFullYear() % 100) + ' ' + p2(dt.getMonth() + 1) + ' ' + p2(dt.getDate());
}

export function drawDate(g, w, h, text, frame) {
  const u = w / 100;
  const bottomInset = frame === 'polaroid' ? u * 27 : frame === 'film' ? u * 10 : frame === 'washi' ? u * 15 : frame === 'cinema' ? Math.max(0, (h - Math.min(h, w / 0.8)) / 2) + u * 3 : frame === 'neon' ? u * 18 : frame === 'magazine' ? u * 20 : u * 5;
  const rightInset = frame === 'none' || !frame ? u * 5 : u * 9;
  g.save();
  g.font = '700 ' + (u * 5).toFixed(1) + 'px "Courier New","DejaVu Sans Mono",monospace';
  g.textAlign = 'right';
  g.textBaseline = 'alphabetic';
  g.shadowColor = 'rgba(255,120,30,0.85)';
  g.shadowBlur = u * 1.6;
  g.fillStyle = '#ffa04a';
  g.fillText(text, w - rightInset, h - bottomInset);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(255,214,150,0.85)';
  g.fillText(text, w - rightInset, h - bottomInset);
  g.restore();
}

/**
 * drawDecor(ctx, w, h, look) — look = {frame, stickers:[...], date (bool), caption, number,
 * dateText}. Paints, in order: frame, stickers, date stamp.
 */
export function drawDecor(g, w, h, look) {
  if (!look) return;
  if (look.frame && look.frame !== 'none') drawFrame(g, w, h, look.frame, look);
  const st = look.stickers || [];
  for (let i = 0; i < st.length; i++) drawSticker(g, w, h, st[i]);
  if (look.date) drawDate(g, w, h, look.dateText || dateText(), look.frame);
}

/** filterById(id) → preset (falls back to 'none') */
export function filterById(id) {
  for (const f of FILTERS) if (f.id === id) return f;
  return FILTERS[0];
}
