// MUGEN CITY — signage texture generators (tex module): shop / neon sign atlases, makeSign
// styles, billboards, graffiti, posters, licence plates, vending machine fronts, traffic signs.
//
// Every name, brand and slogan here is FICTIONAL. Generators are time-sliced (one sign / panel
// per slice) and author in fixed reference units scaled to the quality texture size.

import { RNG, hashString } from '../core/rng.js';
import { FONT_SANS, FONT_SERIF, FONT_ROUND, FONT_LATIN, Slicer, texSize, makeCanvas, css, mixHex, shade, fillTextFit, verticalText, rrect, vgrad, hgrad, flush } from './tex_core.js';
import { frameTable } from './tex_ground.js';

const FONTS = { sans: FONT_SANS, serif: FONT_SERIF, round: FONT_ROUND, latin: FONT_LATIN };
const isLatin = (t) => /^[\x20-\x7e]+$/.test(t);
const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------------------------
// names, slogans, brands
// ---------------------------------------------------------------------------------------------

const PRE = ['ミナト', '夕凪', '月見', '大黒', '小春', '鶴亀', '風見', 'あおば', 'ひので', '星空', '白波', '無限', '千鳥', '菊水', '紅葉', '若葉', '寿', '丸福', '三日月', '天狗', '銀河', '桜坂', '金魚', '福来', 'やまびこ', 'こだま', '北斗', '朝凪', '花月', '一番', 'まんぷく', 'たぬき', 'ルナ', 'すずめ', '灯', '港'];
// '^' = written before the name ("麺屋 ミナト")
const SUF = {
  shop: ['商店', 'ストア', '堂', '屋', '百貨店', '市場', '雑貨店'],
  food: ['食堂', '亭', '寿司', 'カレー', '定食', '弁当', '焼肉', 'そば', '餃子', 'うどん', 'とんかつ', '天ぷら'],
  ramen: ['ラーメン', '拉麺', '中華そば', '^麺屋 '],
  izakaya: ['酒場', '^居酒屋 ', '横丁', '^酒処 ', '^炉端 '],
  bar: ['バー', 'スナック', 'ラウンジ', '^BAR '],
  cafe: ['珈琲', 'カフェ', '喫茶', '^茶房 ', 'ベーカリー'],
  tech: ['電機', 'デンキ', 'モバイル', '無線', 'カメラ'],
  service: ['不動産', '理容室', '美容室', '歯科', 'クリーニング', '自動車', '旅館', '交通'],
  pharmacy: ['薬局', 'ドラッグ', '調剤薬局'],
  karaoke: ['^カラオケ ', '^歌の森 '],
  books: ['書店', '書房', '古書店', '文庫'],
  pawn: ['質店', '^買取 ', 'リサイクル'],
  fun: ['ゲーム', 'シネマ', 'ボウル', 'ホール', '^バッティング '],
};
const KONBINI = ['ムゲンマート', 'デイリーあおば', 'ホシゾラ24', 'ツキミストア', 'コトブキマート', 'ヨルマート'];
const KINDS = Object.keys(SUF).concat(['konbini']);

/** shopName(rng, kind?) → fictional Japanese shop name (deterministic for the rng state) */
export function shopName(rng, kind) {
  if (!kind || (kind !== 'konbini' && !SUF[kind])) kind = rng.pick(KINDS);
  if (kind === 'konbini') return rng.pick(KONBINI);
  const pre = rng.pick(PRE);
  const suf = rng.pick(SUF[kind]);
  return suf[0] === '^' ? suf.slice(1) + pre : pre + suf;
}

const SLOGANS = ['毎日が、ちょっといい日。', 'いつでも、ここに。', '冷たいの、あります。', 'ひと口で、元気。', '未来は、無限大。', '街の灯りを、つなぐ。', '今夜は、ムゲン。', 'はやい・うまい・やすい', 'あなたの街の、いちばん星。', '夏は、これだ。', 'つながる、ひろがる。', '空へ、もっと近く。', 'おかえりなさい。', 'ぜんぶ、笑顔のために。', 'ほっと、ひと息。'];
/** slogan(rng) → short fictional advertising slogan */
export function slogan(rng) {
  return rng.pick(SLOGANS);
}

/** fictional brand names (billboards, vending machines, containers, trucks) */
export const brandNames = ['ムゲン電機', 'KAZAMI', 'TSUKUMO', 'あおば飲料', 'ホシゾラ航空', 'シラナミ水産', '夕凪ビール', '月見珈琲', 'ムゲンコーラ', 'コトブキ製菓', 'ヒノデ自動車', 'MUGEN LINE', 'チドリ銀行', 'ギンガ通信', 'ヤマビコ運輸', 'ムゲン麺'];

// ---------------------------------------------------------------------------------------------
// makeSign styles
// ---------------------------------------------------------------------------------------------

/**
 * Sign style presets for makeSign / drawSignTo. Text may hold a second line after '\n' (or
 * `sub`). Colours are hex numbers. `lit` / `neon` mark signs that glow at night.
 */
export const SIGN_STYLES = {
  shop: { type: 'shop', w: 256, h: 64, bg: 0xf4f1e8, fg: 0x1d1d22, border: 0xb5352f },
  lightbox: { type: 'lightbox', w: 256, h: 64, bg: 0xfbfaf6, fg: 0xc0392b, accent: 0xc0392b, lit: true },
  neon: { type: 'neon', w: 256, h: 80, bg: 0x0b0a10, fg: 0xff4fa3, neon: true },
  vertical: { type: 'vertical', w: 64, h: 256, bg: 0xf8f6f0, fg: 0x1a1a1a, border: 0xc0392b, vertical: true, lit: true },
  banner: { type: 'banner', w: 64, h: 256, bg: 0xc0392b, fg: 0xffffff, vertical: true },
  wood: { type: 'wood', w: 80, h: 288, bg: 0xc9a46e, fg: 0x231a12, vertical: true, serif: true },
  road: { type: 'road', w: 256, h: 128, bg: 0x1b55a8, fg: 0xffffff, border: 0xffffff },
  station: { type: 'station', w: 256, h: 80, bg: 0xfafafa, fg: 0x1a1a1a, accent: 0x2a8a4a, lit: true },
  plate: { type: 'plate', w: 256, h: 96, bg: 0x2357a5, fg: 0xffffff },
  billboard: { type: 'billboard', w: 512, h: 256, bg: 0xf7d24a, fg: 0x1a1a1a, accent: 0xd0312d, lit: true },
  warning: { type: 'warning', w: 256, h: 160, bg: 0xf2c41d, fg: 0x111111, border: 0x111111, title: '注意' },
  danger: { type: 'danger', w: 256, h: 64, bg: 0xf2c41d, fg: 0x111111, border: 0x111111 },
  info: { type: 'info', w: 256, h: 64, bg: 0x1f7a4d, fg: 0xffffff },
};

function lines(text, st) {
  const parts = String(text).split('\n');
  return [parts[0] || '', st.sub || parts[1] || ''];
}
function famFor(st, t) {
  if (st.font && FONTS[st.font]) return FONTS[st.font];
  if (st.serif) return FONT_SERIF;
  return isLatin(t) ? FONT_LATIN : FONT_SANS;
}
/** extruded aluminium frame around a sign face */
function edge(ctx, w, h, col, k) {
  const lw = Math.max(1, Math.min(w, h) * (k || 0.05));
  ctx.strokeStyle = css(col === undefined ? 0x2a2a2e : col);
  ctx.lineWidth = lw;
  ctx.strokeRect(lw / 2, lw / 2, w - lw, h - lw);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = Math.max(0.75, lw * 0.3);
  ctx.strokeRect(lw * 1.1, lw * 1.1, w - lw * 2.2, h - lw * 2.2);
}
/** vertical text fitted into a column */
function vText(ctx, text, cx, top, h, maxW, o) {
  const n = Math.max(1, Array.from(text).length);
  const cell = Math.min(maxW, h / n);
  verticalText(ctx, text, cx, top + (h - cell * n) / 2, cell, o);
}
/** soft glow-through-acrylic gradient for backlit faces */
function backlight(ctx, w, h, bg) {
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.62);
  g.addColorStop(0, css(shade(bg, 1.05)));
  g.addColorStop(1, css(shade(bg, 0.86)));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function neonPath(ctx, col, lw, path) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = css(col);
  ctx.shadowBlur = lw * 4;
  ctx.strokeStyle = css(col, 0.85);
  ctx.lineWidth = lw * 1.5;
  path();
  ctx.stroke();
  ctx.shadowBlur = lw * 1.2;
  ctx.strokeStyle = css(mixHex(col, 0xffffff, 0.3));
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = css(mixHex(col, 0xffffff, 0.8));
  ctx.lineWidth = lw * 0.38;
  ctx.stroke();
  ctx.restore();
}

/** neon text: tube outlines for short words, glowing solid letters for longer ones */
function neonText(ctx, text, cx, cy, maxW, maxH, col, family, outline) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // measure through fillTextFit's sizing on a throwaway alpha
  ctx.globalAlpha = 0;
  const px = fillTextFit(ctx, text, cx, cy, maxW, maxH, { family, weight: '700' });
  ctx.globalAlpha = 1;
  const draw = (mode) => {
    ctx.save();
    ctx.font = '700 ' + px + 'px ' + family;
    const w = ctx.measureText(text).width;
    const sx = Math.min(1, maxW / Math.max(1, w));
    ctx.translate(cx, cy);
    ctx.scale(sx, 1);
    if (mode === 'stroke') ctx.strokeText(text, 0, 0);
    else ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  ctx.lineJoin = 'round';
  if (outline) {
    ctx.shadowColor = css(col);
    ctx.shadowBlur = px * 0.32;
    ctx.strokeStyle = css(col, 0.9);
    ctx.lineWidth = Math.max(1.5, px * 0.085);
    draw('stroke');
    ctx.shadowBlur = px * 0.1;
    ctx.strokeStyle = css(mixHex(col, 0xffffff, 0.35));
    ctx.lineWidth = Math.max(1, px * 0.05);
    draw('stroke');
    ctx.shadowBlur = 0;
    ctx.strokeStyle = css(mixHex(col, 0xffffff, 0.85));
    ctx.lineWidth = Math.max(0.6, px * 0.02);
    draw('stroke');
  } else {
    ctx.shadowColor = css(col);
    ctx.shadowBlur = px * 0.38;
    ctx.fillStyle = css(col);
    draw('fill');
    draw('fill');
    ctx.shadowBlur = 0;
    ctx.fillStyle = css(mixHex(col, 0xffffff, 0.62));
    draw('fill');
    ctx.strokeStyle = css(col, 0.9);
    ctx.lineWidth = Math.max(0.6, px * 0.025);
    draw('stroke');
  }
  ctx.restore();
}

const DRAW = {
  shop(ctx, w, h, text, st) {
    const [main, sub] = lines(text, st);
    ctx.fillStyle = vgrad(ctx, 0, h, [[0, shade(st.bg, 1.05)], [1, shade(st.bg, 0.88)]]);
    ctx.fillRect(0, 0, w, h);
    const band = h * 0.13;
    if (st.border !== undefined && st.border !== null) {
      ctx.fillStyle = css(st.border);
      ctx.fillRect(0, 0, w, band);
      ctx.fillRect(0, h - band * 0.55, w, band * 0.55);
    }
    ctx.fillStyle = css(st.fg);
    const fam = famFor(st, main);
    if (sub) {
      fillTextFit(ctx, main, w / 2, h * 0.46, w * 0.86, h * 0.44, { family: fam });
      ctx.fillStyle = css(st.fg, 0.75);
      fillTextFit(ctx, sub, w / 2, h * 0.78, w * 0.7, h * 0.15, { family: FONT_LATIN, weight: '600' });
    } else fillTextFit(ctx, main, w / 2, h * 0.55, w * 0.88, h * 0.56, { family: fam });
    edge(ctx, w, h);
  },

  lightbox(ctx, w, h, text, st) {
    const [main, sub] = lines(text, st);
    backlight(ctx, w, h, st.bg);
    const acc = st.accent === undefined ? st.fg : st.accent;
    const lb = h * 0.84;
    // logo block: first glyph reversed out of the accent colour
    const ch = Array.from(main.replace(/^[\s]+/, ''))[0] || '';
    ctx.fillStyle = css(acc);
    rrect(ctx, h * 0.08, (h - lb) / 2, lb, lb, lb * 0.18);
    ctx.fill();
    ctx.fillStyle = css(st.bg);
    fillTextFit(ctx, ch, h * 0.08 + lb / 2, h / 2 + lb * 0.03, lb * 0.8, lb * 0.72, { family: famFor(st, ch) });
    // thin accent rule under the name
    ctx.fillStyle = css(acc, 0.85);
    ctx.fillRect(lb + h * 0.22, h * 0.86, w - lb - h * 0.34, Math.max(1, h * 0.035));
    ctx.fillStyle = css(st.fg);
    const x0 = lb + h * 0.18;
    const cw = w - x0 - h * 0.12;
    if (sub) {
      fillTextFit(ctx, main, x0 + cw / 2, h * 0.42, cw, h * 0.46, { family: famFor(st, main) });
      ctx.fillStyle = css(st.fg, 0.7);
      fillTextFit(ctx, sub, x0 + cw / 2, h * 0.73, cw * 0.8, h * 0.14, { family: FONT_LATIN, weight: '600' });
    } else fillTextFit(ctx, main, x0 + cw / 2, h * 0.5, cw, h * 0.56, { family: famFor(st, main) });
    edge(ctx, w, h, 0x3a3b40, 0.045);
  },

  neon(ctx, w, h, text, st) {
    const [main, sub] = lines(text, st);
    ctx.fillStyle = vgrad(ctx, 0, h, [[0, shade(st.bg, 1.5)], [1, st.bg]]);
    ctx.fillRect(0, 0, w, h);
    const col = st.fg;
    const fam = famFor(st, main);
    const vertical = st.vertical || h > w * 1.4;
    if (st.accent !== undefined) {
      const m = Math.min(w, h) * 0.1;
      neonPath(ctx, st.accent, Math.max(1.2, Math.min(w, h) * 0.025), () => {
        rrect(ctx, m, m, w - 2 * m, h - 2 * m, m * 1.2);
      });
    }
    if (vertical) {
      ctx.save();
      ctx.shadowColor = css(col);
      ctx.shadowBlur = w * 0.25;
      ctx.fillStyle = css(col);
      vText(ctx, main, w / 2, h * 0.06, h * 0.88, w * 0.74, { family: fam, weight: '700' });
      vText(ctx, main, w / 2, h * 0.06, h * 0.88, w * 0.74, { family: fam, weight: '700' });
      ctx.shadowBlur = 0;
      ctx.fillStyle = css(mixHex(col, 0xffffff, 0.62));
      vText(ctx, main, w / 2, h * 0.06, h * 0.88, w * 0.74, { family: fam, weight: '700' });
      ctx.restore();
      return;
    }
    const outline = Array.from(main).length <= 5 && h > 40;
    if (sub) {
      neonText(ctx, main, w / 2, h * 0.42, w * 0.84, h * 0.5, col, fam, outline);
      neonText(ctx, sub, w / 2, h * 0.8, w * 0.6, h * 0.16, st.accent === undefined ? mixHex(col, 0xffffff, 0.3) : st.accent, FONT_LATIN, false);
    } else neonText(ctx, main, w / 2, h * 0.53, w * 0.84, h * 0.6, col, fam, outline);
  },

  vertical(ctx, w, h, text, st) {
    const [main] = lines(text, st);
    backlight(ctx, w, h, st.bg);
    const top = w * 0.9;
    const bd = st.border === undefined ? st.fg : st.border;
    ctx.fillStyle = css(bd);
    ctx.fillRect(0, 0, w, top);
    ctx.fillRect(0, h - w * 0.16, w, w * 0.16);
    // emblem in the head block
    ctx.fillStyle = css(st.bg);
    ctx.beginPath();
    ctx.arc(w / 2, top / 2, top * 0.34, 0, TAU);
    ctx.fill();
    ctx.fillStyle = css(bd);
    fillTextFit(ctx, Array.from(main)[0] || '', w / 2, top / 2 + top * 0.02, top * 0.5, top * 0.46, { family: famFor(st, main) });
    ctx.fillStyle = css(st.fg);
    vText(ctx, main, w / 2, top + w * 0.1, h - top - w * 0.36, w * 0.8, { family: famFor(st, main) });
    edge(ctx, w, h, 0x2f3035, 0.07);
  },

  banner(ctx, w, h, text, st) {
    // nobori festival flag: pole sleeve loops on the left, chichi at the top
    const [main] = lines(text, st);
    ctx.fillStyle = css(st.bg);
    ctx.fillRect(0, 0, w, h);
    const sl = w * 0.14;
    ctx.fillStyle = css(st.accent === undefined ? 0xffffff : st.accent);
    ctx.fillRect(0, 0, sl, h);
    ctx.fillRect(0, 0, w, w * 0.14);
    ctx.fillStyle = css(st.bg, 0.9);
    for (let y = w * 0.3; y < h; y += w * 0.55) ctx.fillRect(sl * 0.2, y, sl * 0.6, w * 0.16);
    // fabric folds
    for (let i = 0; i < 5; i++) {
      const x = sl + ((w - sl) * (i + 0.5)) / 5;
      ctx.fillStyle = hgrad(ctx, x - w * 0.12, x + w * 0.12, [[0, 'rgba(0,0,0,0)'], [0.5, i % 2 ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.1)'], [1, 'rgba(0,0,0,0)']]);
      ctx.fillRect(x - w * 0.12, 0, w * 0.24, h);
    }
    ctx.fillStyle = css(st.fg);
    vText(ctx, main, sl + (w - sl) / 2, w * 0.24, h - w * 0.36, (w - sl) * 0.86, { family: famFor(st, main) });
  },

  wood(ctx, w, h, text, st) {
    const [main] = lines(text, st);
    const rng = new RNG(hashString(main) + 7);
    ctx.fillStyle = css(st.bg);
    ctx.fillRect(0, 0, w, h);
    // grain
    for (let i = 0; i < 26; i++) {
      const x = rng.next() * w;
      ctx.strokeStyle = css(shade(st.bg, 0.72 + rng.next() * 0.2), 0.35 + rng.next() * 0.3);
      ctx.lineWidth = 0.6 + rng.next() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      for (let y = 0; y <= h; y += h / 8) ctx.lineTo(x + Math.sin(y * 0.03 + i) * w * 0.04 + (rng.next() - 0.5) * 2, y);
      ctx.stroke();
    }
    ctx.fillStyle = vgrad(ctx, 0, h, [[0, 'rgba(255,255,255,0.08)'], [1, 'rgba(0,0,0,0.18)']]);
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = css(st.fg);
    vText(ctx, main, w / 2, h * 0.07, h * 0.86, w * 0.8, { family: famFor(st, main), weight: '700' });
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = Math.max(1, w * 0.04);
    ctx.strokeRect(0, 0, w, h);
  },

  road(ctx, w, h, text, st) {
    // guide sign: blue, white inset rule, kanji + romaji, optional arrow ('arrow': 'left'|'right'|'up')
    const [main, sub] = lines(text, st);
    ctx.fillStyle = css(st.bg);
    rrect(ctx, 0, 0, w, h, h * 0.08);
    ctx.fill();
    const m = h * 0.06;
    ctx.strokeStyle = css(st.border === undefined ? st.fg : st.border);
    ctx.lineWidth = Math.max(1, h * 0.025);
    rrect(ctx, m, m, w - 2 * m, h - 2 * m, h * 0.05);
    ctx.stroke();
    let cw = w - 4 * m;
    let cx = w / 2;
    if (st.arrow) {
      const s = h * 0.5;
      const ax = st.arrow === 'left' ? m * 2 + s / 2 : w - m * 2 - s / 2;
      cw -= s + m;
      cx = st.arrow === 'left' ? w / 2 + (s + m) / 2 : w / 2 - (s + m) / 2;
      ctx.save();
      ctx.translate(ax, h / 2);
      ctx.rotate(st.arrow === 'left' ? Math.PI : st.arrow === 'up' ? -Math.PI / 2 : 0);
      ctx.fillStyle = css(st.fg);
      ctx.beginPath();
      ctx.moveTo(s / 2, 0);
      ctx.lineTo(0, -s * 0.42);
      ctx.lineTo(0, -s * 0.14);
      ctx.lineTo(-s / 2, -s * 0.14);
      ctx.lineTo(-s / 2, s * 0.14);
      ctx.lineTo(0, s * 0.14);
      ctx.lineTo(0, s * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = css(st.fg);
    fillTextFit(ctx, main, cx, h * (sub ? 0.42 : 0.52), cw, h * (sub ? 0.4 : 0.5), { family: famFor(st, main), weight: '700' });
    if (sub) fillTextFit(ctx, sub, cx, h * 0.74, cw, h * 0.16, { family: FONT_LATIN, weight: '600' });
  },

  station(ctx, w, h, text, st) {
    // station name board: name, romaji, coloured line band with neighbour stations (sub = 'prev|next')
    const [main, sub] = lines(text, st);
    backlight(ctx, w, h, st.bg);
    const band = h * 0.24;
    ctx.fillStyle = css(st.accent);
    ctx.fillRect(0, h - band, w, band);
    // line-colour station dot
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(w / 2, h - band / 2, band * 0.36, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = css(st.accent);
    ctx.lineWidth = Math.max(1, band * 0.12);
    ctx.stroke();
    ctx.fillStyle = css(st.fg);
    fillTextFit(ctx, main, w / 2, h * 0.32, w * 0.8, h * 0.4, { family: famFor(st, main), weight: '700' });
    ctx.fillStyle = css(st.fg, 0.75);
    const roma = st.roma || (sub && sub.indexOf('|') < 0 ? sub : '');
    if (roma) fillTextFit(ctx, roma, w / 2, h * 0.63, w * 0.6, h * 0.13, { family: FONT_LATIN, weight: '600' });
    const nb = (st.next || (sub && sub.indexOf('|') >= 0 ? sub : '')).split('|');
    ctx.fillStyle = '#fff';
    if (nb[0]) fillTextFit(ctx, '← ' + nb[0], w * 0.2, h - band / 2, w * 0.34, band * 0.6, { family: FONT_SANS, weight: '600' });
    if (nb[1]) fillTextFit(ctx, nb[1] + ' →', w * 0.8, h - band / 2, w * 0.34, band * 0.6, { family: FONT_SANS, weight: '600' });
    edge(ctx, w, h, 0x4a4c52, 0.035);
  },

  plate(ctx, w, h, text, st) {
    // address / name plate (住居表示): rounded enamel plate, main line + small second line
    const [main, sub] = lines(text, st);
    ctx.fillStyle = css(shade(st.bg, 0.75));
    rrect(ctx, 0, 0, w, h, h * 0.16);
    ctx.fill();
    ctx.fillStyle = vgrad(ctx, 0, h, [[0, shade(st.bg, 1.08)], [1, shade(st.bg, 0.92)]]);
    rrect(ctx, h * 0.04, h * 0.04, w - h * 0.08, h - h * 0.08, h * 0.13);
    ctx.fill();
    ctx.strokeStyle = css(st.fg, 0.85);
    ctx.lineWidth = Math.max(1, h * 0.025);
    rrect(ctx, h * 0.1, h * 0.1, w - h * 0.2, h - h * 0.2, h * 0.08);
    ctx.stroke();
    ctx.fillStyle = css(st.fg);
    if (sub) {
      fillTextFit(ctx, main, w / 2, h * 0.4, w * 0.8, h * 0.34, { family: famFor(st, main), weight: '700' });
      fillTextFit(ctx, sub, w / 2, h * 0.72, w * 0.7, h * 0.2, { family: famFor(st, sub), weight: '600' });
    } else fillTextFit(ctx, main, w / 2, h * 0.52, w * 0.8, h * 0.48, { family: famFor(st, main), weight: '700' });
  },

  billboard(ctx, w, h, text, st) {
    const [main, sub] = lines(text, st);
    ctx.fillStyle = css(st.bg);
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = css(st.accent);
    ctx.beginPath();
    ctx.moveTo(w * 0.62, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(w * 0.48, h);
    ctx.closePath();
    ctx.fill();
    sunburst(ctx, w * 0.82, h * 0.5, h * 0.9, 14, 'rgba(255,255,255,0.10)');
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = h * 0.05;
    ctx.fillStyle = css(st.fg);
    fillTextFit(ctx, main, w * 0.47, h * 0.42, w * 0.84, h * 0.36, { family: famFor(st, main), stroke: true });
    ctx.restore();
    if (sub) {
      ctx.fillStyle = css(st.fg);
      ctx.fillRect(0, h * 0.74, w, h * 0.17);
      ctx.fillStyle = css(st.bg);
      fillTextFit(ctx, sub, w / 2, h * 0.825, w * 0.84, h * 0.12, { family: famFor(st, sub), weight: '700' });
    }
    edge(ctx, w, h, 0x2a2a2e, 0.02);
  },

  warning(ctx, w, h, text, st) {
    const [main, sub] = lines(text, st);
    ctx.fillStyle = css(st.bg);
    ctx.fillRect(0, 0, w, h);
    const m = Math.min(w, h) * 0.05;
    ctx.strokeStyle = css(st.border);
    ctx.lineWidth = m * 0.6;
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
    const th = h * 0.28;
    ctx.fillStyle = css(st.border);
    ctx.fillRect(m, m, w - 2 * m, th);
    // exclamation triangle in the title band
    const tx = w * 0.2;
    ctx.fillStyle = css(st.bg);
    ctx.beginPath();
    ctx.moveTo(tx, m + th * 0.14);
    ctx.lineTo(tx + th * 0.42, m + th * 0.86);
    ctx.lineTo(tx - th * 0.42, m + th * 0.86);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = css(st.border);
    fillTextFit(ctx, '!', tx, m + th * 0.58, th * 0.3, th * 0.5, { family: FONT_LATIN });
    ctx.fillStyle = css(st.bg);
    fillTextFit(ctx, st.title || '注意', w * 0.56, m + th * 0.54, w * 0.5, th * 0.72, { family: FONT_SANS });
    ctx.fillStyle = css(st.fg);
    if (sub) {
      fillTextFit(ctx, main, w / 2, h * 0.56, w * 0.82, h * 0.22, { family: famFor(st, main) });
      fillTextFit(ctx, sub, w / 2, h * 0.8, w * 0.8, h * 0.13, { family: famFor(st, sub), weight: '600' });
    } else fillTextFit(ctx, main, w / 2, h * 0.64, w * 0.82, h * 0.3, { family: famFor(st, main) });
  },

  danger(ctx, w, h, text, st) {
    const [main] = lines(text, st);
    ctx.fillStyle = css(st.bg);
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    const m = h * 0.16;
    ctx.rect(m, m, w - 2 * m, h - 2 * m);
    ctx.clip('evenodd');
    ctx.fillStyle = css(st.border);
    for (let x = -h; x < w + h; x += h * 0.5) {
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + h * 0.25, h);
      ctx.lineTo(x + h * 1.25, 0);
      ctx.lineTo(x + h, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = css(st.fg);
    fillTextFit(ctx, main, w / 2, h / 2 + h * 0.02, w * 0.8, h * 0.5, { family: famFor(st, main) });
  },

  info(ctx, w, h, text, st) {
    const [main, sub] = lines(text, st);
    ctx.fillStyle = vgrad(ctx, 0, h, [[0, shade(st.bg, 1.06)], [1, shade(st.bg, 0.9)]]);
    ctx.fillRect(0, 0, w, h);
    const m = h * 0.09;
    ctx.strokeStyle = css(st.fg, 0.9);
    ctx.lineWidth = Math.max(1, h * 0.03);
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
    ctx.fillStyle = css(st.fg);
    if (sub) {
      fillTextFit(ctx, main, w / 2, h * 0.43, w * 0.82, h * 0.42, { family: famFor(st, main) });
      fillTextFit(ctx, sub, w / 2, h * 0.75, w * 0.7, h * 0.16, { family: FONT_LATIN, weight: '600' });
    } else fillTextFit(ctx, main, w / 2, h * 0.53, w * 0.82, h * 0.52, { family: famFor(st, main) });
  },
};

/**
 * drawSignTo(ctx, x, y, w, h, text, style) — renders one sign face into a box.
 * `style` is a resolved style object (see SIGN_STYLES).
 */
export function drawSignTo(ctx, x, y, w, h, text, st) {
  st = st || SIGN_STYLES.shop;
  const fn = DRAW[st.type] || (st.neon ? DRAW.neon : st.vertical ? DRAW.vertical : DRAW.shop);
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  fn(ctx, w, h, String(text), st);
  ctx.restore();
}

function sunburst(ctx, cx, cy, r, n, col) {
  ctx.fillStyle = col;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a, a + TAU / n / 2);
    ctx.closePath();
    ctx.fill();
  }
}

// ---------------------------------------------------------------------------------------------
// licence plates (fictional format: fictional region + class number / kana + serial)
// ---------------------------------------------------------------------------------------------

const REGIONS = ['無限', '夕凪', '風見', '月見', '白波', '星浦', '鶴丘', '朝霧'];
const KANA_P = 'さすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるろ';
const KANA_C = 'あいうえかきくけこを';
const PLATE_KINDS = ['private', 'private', 'private', 'private', 'kei', 'kei', 'commercial', 'kei_commercial', 'rental'];
const PLATE_COL = {
  private: [0xf3f3ec, 0x1f5c38],
  rental: [0xf3f3ec, 0x1f5c38],
  kei: [0xf1d02c, 0x1a1a1a],
  commercial: [0x1f5c38, 0xf3f3ec],
  kei_commercial: [0x161616, 0xf1d02c],
};

/** plateSpec(rng, kind?) → {kind, region, cls, kana, serial, text} */
export function plateSpec(rng, kind) {
  if (!PLATE_COL[kind]) kind = rng.pick(PLATE_KINDS);
  const region = rng.pick(REGIONS);
  const kei = kind === 'kei' || kind === 'kei_commercial';
  const comm = kind === 'commercial' || kind === 'kei_commercial';
  let cls = comm ? (kei ? '4' : rng.pick(['1', '4'])) : kei ? rng.pick(['5', '58']) : rng.pick(['3', '5']);
  while (cls.length < 3) cls += String(rng.int(10));
  const kana = kind === 'rental' ? rng.pick(['わ', 'れ']) : Array.from(comm ? KANA_C : KANA_P)[rng.int(comm ? KANA_C.length : KANA_P.length)];
  const n = 1 + rng.int(9999);
  const serial = n >= 1000 ? String(n).slice(0, 2) + '-' + String(n).slice(2) : '・'.repeat(4 - String(n).length) + String(n);
  return { kind, region, cls, kana, serial, text: region + ' ' + cls + ' ' + kana + ' ' + serial };
}

/** drawPlateSpec(ctx, w, h, spec) — paints a plate into (0,0,w,h) (aspect 2:1) */
function drawPlateSpec(ctx, w, h, sp) {
  const [bg, fg] = PLATE_COL[sp.kind] || PLATE_COL.private;
  ctx.fillStyle = css(shade(bg, 0.7));
  rrect(ctx, 0, 0, w, h, h * 0.08);
  ctx.fill();
  ctx.fillStyle = vgrad(ctx, 0, h, [[0, shade(bg, 1.04)], [1, shade(bg, 0.93)]]);
  rrect(ctx, h * 0.03, h * 0.03, w - h * 0.06, h - h * 0.06, h * 0.07);
  ctx.fill();
  ctx.strokeStyle = css(fg);
  ctx.lineWidth = Math.max(1, h * 0.022);
  rrect(ctx, h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12, h * 0.05);
  ctx.stroke();
  // bolts
  for (const bx of [0.2, 0.8]) {
    const g = ctx.createRadialGradient(w * bx - h * 0.015, h * 0.17, 0, w * bx, h * 0.18, h * 0.055);
    g.addColorStop(0, '#f4f4f4');
    g.addColorStop(1, '#7c7c80');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(w * bx, h * 0.18, h * 0.05, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = css(fg);
  fillTextFit(ctx, sp.region + ' ' + sp.cls, w / 2, h * 0.27, w * 0.46, h * 0.24, { family: FONT_SANS, weight: '700' });
  fillTextFit(ctx, sp.kana, w * 0.13, h * 0.68, w * 0.12, h * 0.24, { family: FONT_SANS, weight: '700' });
  fillTextFit(ctx, sp.serial, w * 0.58, h * 0.66, w * 0.72, h * 0.52, { family: FONT_LATIN, weight: '700', squeeze: 0.5 });
}

/** drawPlate(ctx, w, h, rng, kind?) → plate text; paints a fictional licence plate */
export function drawPlate(ctx, w, h, rng, kind) {
  const sp = plateSpec(rng, kind);
  drawPlateSpec(ctx, w, h, sp);
  return sp.text;
}

// ---------------------------------------------------------------------------------------------
// shared helpers for the generators
// ---------------------------------------------------------------------------------------------

/** canvas sized from a reference width (1024-unit authoring) → {c, ctx, W, H, k} */
function refCanvas(refW, refH, base) {
  const W = texSize(base || refW);
  const k = W / refW;
  const H = Math.round(refH * k);
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  return { c, ctx, W, H, k };
}

/** Sobel normal map from a height canvas of any aspect (R channel), time-sliced */
function* rectNormal(hc, strength) {
  const w = hc.width;
  const h = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const S = new Slicer();
  const k = (strength * (w / 256)) / 255;
  const at = (x, y) => src[((y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)) * 4];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) * k;
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) * k;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const j = (y * w + x) * 4;
      d[j] = (-dx * inv * 0.5 + 0.5) * 255;
      d[j + 1] = (dy * inv * 0.5 + 0.5) * 255;
      d[j + 2] = (inv * 0.5 + 0.5) * 255;
      d[j + 3] = 255;
    }
    if (S.due()) yield;
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/** paper / print grain + subtle fading over a canvas region */
function grain(ctx, x, y, w, h, rng, amt) {
  const n = Math.round((w * h) / 90);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,' + amt * rng.next() + ')' : 'rgba(0,0,0,' + amt * rng.next() + ')';
    ctx.fillRect(x + rng.next() * w, y + rng.next() * h, 1 + rng.next() * 1.5, 1 + rng.next() * 1.5);
  }
}

// ---------------------------------------------------------------------------------------------
// sign_atlas — dozens of fictional shop signs (horizontal, vertical, nobori, small icons)
// ---------------------------------------------------------------------------------------------

const SIGN_COLS = [
  // [bg, fg, border/accent, style]
  [0xf4f1e8, 0x1d1d22, 0xb5352f, 'shop'],
  [0xfbfaf6, 0xc0392b, 0xc0392b, 'lightbox'],
  [0x1d3f72, 0xffffff, 0xf2c41d, 'shop'],
  [0x1f7a4d, 0xffffff, null, 'info'],
  [0x17171b, 0xe8c66a, 0xe8c66a, 'shop'],
  [0xfbfaf6, 0x1d6bb8, 0x1d6bb8, 'lightbox'],
  [0xe8742a, 0xffffff, 0x8a3a12, 'shop'],
  [0xf6d64a, 0x1a1a1a, 0x1a1a1a, 'shop'],
  [0xb8282e, 0xffffff, 0xf4e6c8, 'shop'],
  [0xfbfaf6, 0x2f7d4f, 0x2f7d4f, 'lightbox'],
  [0x6b4a2c, 0xf3ead6, 0x3d2a1c, 'shop'],
  [0x8fd0e8, 0x173a55, 0x173a55, 'shop'],
];
const NOBORI = [['ラーメン', 0xc0392b], ['営業中', 0x1d5fb0], ['大売出し', 0xd6302c], ['新発売', 0x2f7d4f], ['生ビール', 0xe2a21a], ['焼きたて', 0x8a4b22]];
const SQUARES = [['薬', 0x2f7d4f, 'cross'], ['ATM', 0x1d5fb0, 'text'], ['P', 0x1d5fb0, 'text'], ['質', 0x17171b, 'circle'], ['湯', 0x1d3f72, 'noren'], ['24H', 0xe8742a, 'text'], ['理容', 0xffffff, 'pole']];

const SIGN_LIST = (() => {
  const rng = new RNG(0x51a7);
  const list = [];
  const kinds = ['food', 'ramen', 'shop', 'cafe', 'tech', 'service', 'pharmacy', 'books', 'izakaya', 'konbini', 'pawn', 'fun'];
  for (let i = 0; i < 36; i++) {
    const kind = kinds[i % kinds.length];
    const col = SIGN_COLS[(i * 5) % SIGN_COLS.length];
    let text = shopName(rng, kind);
    if (rng.chance(0.25) && col[3] !== 'lightbox') text += '\n' + ['SINCE 1968', 'OPEN 10:00-22:00', 'TAKE OUT OK', 'FREE Wi-Fi', 'MUGEN CITY'][rng.int(5)];
    list.push(['sign_' + list.length, 240, 60, { text, style: col[3], kind, vertical: false, lit: col[3] === 'lightbox' || rng.chance(0.55), bg: col[0], fg: col[1], border: col[2] }]);
  }
  const vkinds = ['bar', 'izakaya', 'karaoke', 'ramen', 'pharmacy', 'cafe', 'food', 'bar', 'service', 'fun'];
  for (let i = 0; i < 10; i++) {
    let text = shopName(rng, vkinds[i % vkinds.length]);
    if (Array.from(text).length > 7) text = Array.from(text).slice(0, 7).join('');
    const col = [[0xf8f6f0, 0x1a1a1a, 0xc0392b], [0xf8f6f0, 0x1d3f72, 0x1d3f72], [0x17171b, 0xf4e6c8, 0xb5352f], [0xfff7d6, 0x8a2a12, 0xe8742a], [0xf8f6f0, 0x2f7d4f, 0x2f7d4f]][i % 5];
    list.push(['sign_' + list.length, 64, 256, { text, style: 'vertical', kind: vkinds[i % vkinds.length], vertical: true, lit: true, bg: col[0], fg: col[1], border: col[2] }]);
  }
  for (const [t, c] of NOBORI.slice(0, 4)) list.push(['sign_' + list.length, 64, 256, { text: t, style: 'banner', kind: 'banner', vertical: true, lit: false, bg: c, fg: 0xffffff }]);
  for (const [t, c, shape] of SQUARES) list.push(['sign_' + list.length, 128, 128, { text: t, style: 'icon', kind: 'icon', shape, vertical: false, lit: shape !== 'noren', bg: c, fg: 0xffffff }]);
  return list;
})();
const SIGN_TABLE = frameTable(SIGN_LIST, 1024, 1024, 6, (f) => ({ text: f[3].text, style: f[3].style, kind: f[3].kind, vertical: f[3].vertical, lit: f[3].lit }));

function drawIconSign(ctx, s, t, bg, shape) {
  if (shape === 'cross') {
    ctx.fillStyle = '#f8f8f4';
    rrect(ctx, 0, 0, s, s, s * 0.1);
    ctx.fill();
    ctx.fillStyle = css(bg);
    const a = s * 0.2;
    ctx.fillRect(s / 2 - a / 2, s * 0.12, a, s * 0.5);
    ctx.fillRect(s / 2 - s * 0.25, s * 0.37 - a / 2, s * 0.5, a);
    fillTextFit(ctx, 'くすり', s / 2, s * 0.8, s * 0.8, s * 0.2, { family: FONT_SANS });
  } else if (shape === 'circle') {
    ctx.fillStyle = '#2b2b2b';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#f4efe2';
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.42, 0, TAU);
    ctx.fill();
    ctx.fillStyle = css(bg);
    fillTextFit(ctx, t, s / 2, s / 2 + s * 0.02, s * 0.6, s * 0.6, { family: FONT_SERIF });
  } else if (shape === 'noren') {
    ctx.fillStyle = css(bg);
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#d9cfb8';
    ctx.fillRect(0, 0, s, s * 0.08);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 1; i < 3; i++) ctx.fillRect((s * i) / 3 - 1, s * 0.08, 2, s);
    ctx.fillStyle = '#fff';
    fillTextFit(ctx, t, s / 2, s * 0.55, s * 0.62, s * 0.6, { family: FONT_SERIF });
  } else if (shape === 'pole') {
    // barber pole
    ctx.fillStyle = '#e8e8ea';
    ctx.fillRect(0, 0, s, s);
    ctx.save();
    rrect(ctx, s * 0.3, s * 0.06, s * 0.4, s * 0.88, s * 0.2);
    ctx.clip();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, s, s);
    for (let y = -s; y < s * 2; y += s * 0.3) {
      ctx.fillStyle = (y / (s * 0.3)) % 2 ? '#c8202a' : '#1d4fa8';
      ctx.beginPath();
      ctx.moveTo(s * 0.3, y);
      ctx.lineTo(s * 0.7, y - s * 0.2);
      ctx.lineTo(s * 0.7, y - s * 0.12);
      ctx.lineTo(s * 0.3, y + s * 0.08);
      ctx.fill();
    }
    ctx.fillStyle = hgrad(ctx, s * 0.3, s * 0.7, [[0, 'rgba(0,0,0,0.3)'], [0.35, 'rgba(255,255,255,0.35)'], [1, 'rgba(0,0,0,0.35)']]);
    ctx.fillRect(0, 0, s, s);
    ctx.restore();
  } else {
    backlight(ctx, s, s, bg);
    ctx.fillStyle = '#fff';
    fillTextFit(ctx, t, s / 2, s / 2 + s * 0.03, s * 0.8, s * 0.6, { family: isLatin(t) ? FONT_LATIN : FONT_SANS });
  }
  edge(ctx, s, s, 0x2f3035, 0.035);
}

function* signAtlas(key, seed) {
  const { c, ctx, W, H, k } = refCanvas(1024, 1024);
  ctx.fillStyle = '#3a3a3e';
  ctx.fillRect(0, 0, W, H);
  const lit = [];
  for (const name in SIGN_TABLE) {
    const f = SIGN_TABLE[name];
    const spec = SIGN_LIST[f.index][3];
    const x = Math.round(f.x * k);
    const y = Math.round(f.y * k);
    const w = Math.round(f.w * k);
    const h = Math.round(f.h * k);
    if (spec.style === 'icon') {
      ctx.save();
      ctx.translate(x, y);
      drawIconSign(ctx, w, spec.text, spec.bg, spec.shape);
      ctx.restore();
    } else {
      const st = Object.assign({}, SIGN_STYLES[spec.style] || SIGN_STYLES.shop, { bg: spec.bg, fg: spec.fg });
      if (spec.border !== null && spec.border !== undefined) {
        st.border = spec.border;
        if (spec.style === 'lightbox') st.accent = spec.border;
      }
      drawSignTo(ctx, x, y, w, h, spec.text, st);
    }
    if (spec.lit) lit.push([x, y, w, h]);
    flush(ctx);
    yield;
  }
  // emissive: lit faces glow as printed, everything else black
  const e = makeCanvas(W, H);
  const ex = e.getContext('2d');
  ex.fillStyle = '#000';
  ex.fillRect(0, 0, W, H);
  for (const [x, y, w, h] of lit) ex.drawImage(c, x, y, w, h, x, y, w, h);
  flush(ex);
  return { map: c, emissiveMap: e, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// neon_atlas — neon tubes on dark backing (emissive = map)
// ---------------------------------------------------------------------------------------------

const NEON_COLS = [0xff4fa3, 0x3fe0ff, 0xffd23f, 0x5dff7a, 0xff3b30, 0xb46bff, 0xff8a2a, 0xcfe8ff];
const NEON_ICONS = ['cocktail', 'heart', 'star', 'arrow', 'mug', 'note', 'moon', 'bowl'];
const NEON_LIST = (() => {
  const rng = new RNG(0x4e0);
  const words = ['BAR', 'OPEN', '営業中', 'カラオケ', 'HOTEL', 'LIVE', '居酒屋', '焼鳥', 'ラーメン', 'GAME', 'CLUB', '24H', 'COCKTAILS', 'ムゲン'];
  const kinds = ['bar', 'karaoke', 'izakaya', 'ramen', 'fun', 'cafe'];
  const list = [];
  for (let i = 0; i < 32; i++) {
    const text = i < words.length ? words[i] : shopName(rng, kinds[i % kinds.length]);
    const color = NEON_COLS[(i * 3) % NEON_COLS.length];
    list.push(['neon_' + list.length, 240, 76, { text, color, accent: rng.chance(0.45) ? NEON_COLS[(i * 3 + 2) % NEON_COLS.length] : undefined, vertical: false, kind: 'word', flicker: rng.chance(0.2) }]);
  }
  for (let i = 0; i < 14; i++) {
    let text = shopName(rng, ['bar', 'karaoke', 'izakaya', 'ramen', 'fun'][i % 5]);
    if (Array.from(text).length > 6) text = Array.from(text).slice(0, 6).join('');
    list.push(['neon_' + list.length, 64, 256, { text, color: NEON_COLS[(i * 5 + 1) % NEON_COLS.length], vertical: true, kind: 'vertical', flicker: rng.chance(0.2) }]);
  }
  for (let i = 0; i < NEON_ICONS.length; i++) list.push(['neon_' + list.length, 128, 128, { text: NEON_ICONS[i], color: NEON_COLS[(i * 7 + 2) % NEON_COLS.length], vertical: false, kind: 'icon', flicker: false }]);
  return list;
})();
const NEON_TABLE = frameTable(NEON_LIST, 1024, 1024, 6, (f) => ({ text: f[3].text, color: f[3].color, kind: f[3].kind, vertical: f[3].vertical, flicker: f[3].flicker }));

function neonIcon(ctx, s, name, col) {
  const lw = s * 0.035;
  const c = s / 2;
  const P = (fn) => neonPath(ctx, col, lw, () => {
    ctx.beginPath();
    fn();
  });
  if (name === 'cocktail') {
    P(() => {
      ctx.moveTo(s * 0.22, s * 0.22);
      ctx.lineTo(s * 0.78, s * 0.22);
      ctx.lineTo(c, s * 0.55);
      ctx.closePath();
      ctx.moveTo(c, s * 0.55);
      ctx.lineTo(c, s * 0.8);
      ctx.moveTo(s * 0.36, s * 0.82);
      ctx.lineTo(s * 0.64, s * 0.82);
    });
    neonPath(ctx, mixHex(col, 0x5dff7a, 0.7), lw, () => {
      ctx.beginPath();
      ctx.arc(s * 0.6, s * 0.3, s * 0.05, 0, TAU);
      ctx.moveTo(s * 0.6, s * 0.3);
      ctx.lineTo(s * 0.72, s * 0.12);
    });
  } else if (name === 'heart') {
    P(() => {
      ctx.moveTo(c, s * 0.78);
      ctx.bezierCurveTo(s * 0.12, s * 0.5, s * 0.18, s * 0.16, c, s * 0.32);
      ctx.bezierCurveTo(s * 0.82, s * 0.16, s * 0.88, s * 0.5, c, s * 0.78);
    });
  } else if (name === 'star') {
    P(() => {
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? s * 0.16 : s * 0.36;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        if (i) ctx.lineTo(c + Math.cos(a) * r, c + 0.02 * s + Math.sin(a) * r);
        else ctx.moveTo(c + Math.cos(a) * r, c + 0.02 * s + Math.sin(a) * r);
      }
      ctx.closePath();
    });
  } else if (name === 'arrow') {
    P(() => {
      ctx.moveTo(s * 0.14, s * 0.4);
      ctx.lineTo(s * 0.56, s * 0.4);
      ctx.lineTo(s * 0.56, s * 0.26);
      ctx.lineTo(s * 0.86, c);
      ctx.lineTo(s * 0.56, s * 0.74);
      ctx.lineTo(s * 0.56, s * 0.6);
      ctx.lineTo(s * 0.14, s * 0.6);
      ctx.closePath();
    });
  } else if (name === 'mug') {
    P(() => {
      ctx.rect(s * 0.24, s * 0.3, s * 0.38, s * 0.48);
      ctx.moveTo(s * 0.62, s * 0.4);
      ctx.arc(s * 0.62, s * 0.52, s * 0.12, -Math.PI / 2, Math.PI / 2);
    });
    neonPath(ctx, 0xfff4d6, lw * 0.8, () => {
      ctx.beginPath();
      ctx.moveTo(s * 0.22, s * 0.3);
      ctx.bezierCurveTo(s * 0.22, s * 0.16, s * 0.4, s * 0.24, s * 0.44, s * 0.18);
      ctx.bezierCurveTo(s * 0.5, s * 0.24, s * 0.64, s * 0.14, s * 0.64, s * 0.3);
    });
  } else if (name === 'note') {
    P(() => {
      ctx.moveTo(s * 0.38, s * 0.7);
      ctx.lineTo(s * 0.38, s * 0.22);
      ctx.lineTo(s * 0.72, s * 0.16);
      ctx.lineTo(s * 0.72, s * 0.62);
      ctx.moveTo(s * 0.41, s * 0.7);
      ctx.arc(s * 0.3, s * 0.7, s * 0.09, 0, TAU);
      ctx.moveTo(s * 0.75, s * 0.62);
      ctx.arc(s * 0.64, s * 0.62, s * 0.09, 0, TAU);
    });
  } else if (name === 'moon') {
    P(() => {
      ctx.arc(c, c, s * 0.32, Math.PI * 0.3, Math.PI * 1.7);
      ctx.arc(c + s * 0.14, c - s * 0.04, s * 0.26, Math.PI * 1.55, Math.PI * 0.45, true);
      ctx.closePath();
    });
  } else {
    // ramen bowl with chopsticks and steam
    P(() => {
      ctx.moveTo(s * 0.18, s * 0.52);
      ctx.lineTo(s * 0.82, s * 0.52);
      ctx.arc(c, s * 0.52, s * 0.32, 0, Math.PI);
      ctx.moveTo(s * 0.6, s * 0.46);
      ctx.lineTo(s * 0.86, s * 0.2);
      ctx.moveTo(s * 0.54, s * 0.46);
      ctx.lineTo(s * 0.78, s * 0.16);
    });
    neonPath(ctx, 0xfff4d6, lw * 0.7, () => {
      ctx.beginPath();
      for (const x of [0.32, 0.44]) {
        ctx.moveTo(s * x, s * 0.42);
        ctx.bezierCurveTo(s * (x - 0.06), s * 0.34, s * (x + 0.06), s * 0.28, s * x, s * 0.18);
      }
    });
  }
}

function* neonAtlas(key, seed) {
  const { c, ctx, W, H, k } = refCanvas(1024, 1024);
  ctx.fillStyle = '#050407';
  ctx.fillRect(0, 0, W, H);
  for (const name in NEON_TABLE) {
    const f = NEON_TABLE[name];
    const spec = NEON_LIST[f.index][3];
    const x = Math.round(f.x * k);
    const y = Math.round(f.y * k);
    const w = Math.round(f.w * k);
    const h = Math.round(f.h * k);
    if (spec.kind === 'icon') {
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = '#0c0b10';
      ctx.fillRect(0, 0, w, h);
      neonIcon(ctx, w, spec.text, spec.color);
      ctx.restore();
    } else {
      const st = Object.assign({}, SIGN_STYLES.neon, { fg: spec.color, vertical: spec.vertical });
      if (spec.accent !== undefined) st.accent = spec.accent;
      drawSignTo(ctx, x, y, w, h, spec.text, st);
    }
    flush(ctx);
    yield;
  }
  return { map: c, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// billboards (1024 × 512 authoring units, emissive = map: lit by floodlights at night)
// ---------------------------------------------------------------------------------------------

function can(ctx, x, y, w, h, col, label, labelCol) {
  ctx.save();
  ctx.fillStyle = hgrad(ctx, x, x + w, [[0, shade(col, 0.55)], [0.25, shade(col, 1.15)], [0.38, mixHex(col, 0xffffff, 0.5)], [0.5, shade(col, 1.0)], [1, shade(col, 0.45)]]);
  rrect(ctx, x, y, w, h, w * 0.08);
  ctx.fill();
  // rims
  ctx.fillStyle = hgrad(ctx, x, x + w, [[0, '#6b6e74'], [0.35, '#eef0f2'], [1, '#55585e']]);
  ctx.fillRect(x + w * 0.04, y, w * 0.92, h * 0.06);
  ctx.fillRect(x + w * 0.04, y + h * 0.95, w * 0.92, h * 0.05);
  if (label) {
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = css(labelCol === undefined ? 0xffffff : labelCol);
    fillTextFit(ctx, label, 0, 0, h * 0.7, w * 0.42, { family: FONT_LATIN, weight: '900' });
  }
  ctx.restore();
}

function bottle(ctx, x, y, w, h, col, cap, label) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + w * 0.36, y + h * 0.06);
  ctx.lineTo(x + w * 0.36, y + h * 0.14);
  ctx.bezierCurveTo(x + w * 0.05, y + h * 0.24, x, y + h * 0.3, x, y + h * 0.36);
  ctx.lineTo(x, y + h * 0.96);
  ctx.quadraticCurveTo(x, y + h, x + w * 0.1, y + h);
  ctx.lineTo(x + w * 0.9, y + h);
  ctx.quadraticCurveTo(x + w, y + h, x + w, y + h * 0.96);
  ctx.lineTo(x + w, y + h * 0.36);
  ctx.bezierCurveTo(x + w, y + h * 0.3, x + w * 0.95, y + h * 0.24, x + w * 0.64, y + h * 0.14);
  ctx.lineTo(x + w * 0.64, y + h * 0.06);
  ctx.closePath();
  ctx.fillStyle = hgrad(ctx, x, x + w, [[0, shade(col, 0.6)], [0.3, mixHex(col, 0xffffff, 0.45)], [0.55, col], [1, shade(col, 0.5)]]);
  ctx.fill();
  ctx.fillStyle = css(cap);
  ctx.fillRect(x + w * 0.33, y, w * 0.34, h * 0.08);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(x, y + h * 0.48, w, h * 0.26);
  ctx.fillStyle = css(shade(col, 0.7));
  if (label) fillTextFit(ctx, label, x + w / 2, y + h * 0.61, w * 0.86, h * 0.12, { family: FONT_SANS });
  ctx.restore();
}

function cloud(ctx, x, y, r, a) {
  ctx.fillStyle = 'rgba(255,255,255,' + a + ')';
  for (const [dx, dy, k] of [[0, 0, 1], [r * 0.9, r * 0.2, 0.8], [-r * 0.9, r * 0.25, 0.7], [r * 0.4, -r * 0.4, 0.75], [-r * 0.35, -r * 0.3, 0.6]]) {
    ctx.beginPath();
    ctx.arc(x + dx, y + dy, r * k, 0, TAU);
    ctx.fill();
  }
}

function skyline(ctx, x0, base, w, hMax, col, rng, winCol) {
  let x = x0;
  while (x < x0 + w) {
    const bw = 30 + rng.next() * 60;
    const bh = hMax * (0.3 + rng.next() * 0.7);
    ctx.fillStyle = css(col);
    ctx.fillRect(x, base - bh, bw, bh);
    if (winCol) {
      ctx.fillStyle = winCol;
      for (let yy = base - bh + 8; yy < base - 6; yy += 10) for (let xx = x + 5; xx < x + bw - 6; xx += 9) if (rng.chance(0.45)) ctx.fillRect(xx, yy, 4, 5);
    }
    x += bw + 2;
  }
}

function headline(ctx, text, cx, cy, maxW, maxH, fill, stroke, fam) {
  ctx.save();
  ctx.lineJoin = 'round';
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = maxH * 0.16;
  }
  ctx.fillStyle = fill;
  fillTextFit(ctx, text, cx, cy, maxW, maxH, { family: fam || FONT_SANS, stroke: !!stroke });
  ctx.restore();
}

function logoTag(ctx, text, x, y, w, h, bg, fg, fam) {
  ctx.fillStyle = bg;
  rrect(ctx, x, y, w, h, h * 0.2);
  ctx.fill();
  ctx.fillStyle = fg;
  fillTextFit(ctx, text, x + w / 2, y + h * 0.53, w * 0.86, h * 0.62, { family: fam || FONT_LATIN, weight: '900' });
}

const BILLBOARDS = [
  {
    title: 'ムゲンコーラ',
    brand: 'MUGEN COLA',
    *draw(ctx, rng) {
      ctx.fillStyle = vgrad(ctx, 0, 512, [[0, 0xe3262e], [1, 0x9c1018]]);
      ctx.fillRect(0, 0, 1024, 512);
      sunburst(ctx, 760, 260, 700, 22, 'rgba(255,255,255,0.07)');
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(0, 380);
      ctx.bezierCurveTo(300, 300, 600, 470, 1024, 360);
      ctx.lineTo(1024, 400);
      ctx.bezierCurveTo(600, 510, 300, 350, 0, 420);
      ctx.fill();
      yield;
      for (let i = 0; i < 40; i++) {
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.2 + rng.next() * 0.4) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(620 + rng.next() * 380, 40 + rng.next() * 420, 3 + rng.next() * 12, 0, TAU);
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(780, 250);
      ctx.rotate(0.18);
      can(ctx, -85, -190, 170, 380, 0xd2202a, 'MUGEN COLA');
      ctx.restore();
      yield;
      headline(ctx, '夏は、これだ。', 330, 170, 600, 120, '#fff', 'rgba(90,0,0,0.5)');
      yield;
      ctx.fillStyle = '#fff';
      fillTextFit(ctx, 'MUGEN COLA', 300, 290, 420, 70, { family: FONT_LATIN, weight: '900' });
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      fillTextFit(ctx, '※画像はイメージです', 120, 490, 180, 16, { family: FONT_SANS, weight: '400' });
    },
  },
  {
    title: 'TSUKUMO MOBILE',
    brand: 'TSUKUMO',
    *draw(ctx, rng) {
      ctx.fillStyle = hgrad(ctx, 0, 1024, [[0, 0x14185a], [0.6, 0x3a1f8a], [1, 0x7d2fb0]]);
      ctx.fillRect(0, 0, 1024, 512);
      for (let i = 0; i < 6; i++) {
        ctx.strokeStyle = 'rgba(120,200,255,' + (0.08 + i * 0.02) + ')';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(760, 260, 120 + i * 60, -1.2, 1.2);
        ctx.stroke();
      }
      yield;
      // phone
      ctx.save();
      ctx.translate(760, 260);
      ctx.rotate(-0.12);
      ctx.fillStyle = '#111217';
      rrect(ctx, -105, -215, 210, 430, 30);
      ctx.fill();
      ctx.fillStyle = vgrad(ctx, -200, 200, [[0, 0x3fe0ff], [0.5, 0x6a5cff], [1, 0xff4fa3]]);
      rrect(ctx, -94, -202, 188, 404, 22);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      fillTextFit(ctx, '12:00', 0, -120, 140, 50, { family: FONT_LATIN, weight: '300' });
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      for (let i = 0; i < 8; i++) {
        rrect(ctx, -70 + (i % 4) * 37, 20 + Math.floor(i / 4) * 40, 26, 26, 7);
        ctx.fill();
      }
      ctx.restore();
      yield;
      headline(ctx, 'つながる、ひろがる。', 340, 190, 600, 90, '#fff');
      yield;
      ctx.fillStyle = '#9fe8ff';
      fillTextFit(ctx, 'TSUKUMO MOBILE', 340, 290, 440, 54, { family: FONT_LATIN, weight: '800' });
      logoTag(ctx, '新登場', 110, 360, 160, 60, '#ffd23f', '#14185a', FONT_SANS);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      fillTextFit(ctx, 'ツクモ通信の新しいスマートフォン', 520, 392, 420, 26, { family: FONT_SANS, weight: '500' });
    },
  },
  {
    title: '夕凪ビール',
    brand: '夕凪ビール',
    *draw(ctx, rng) {
      ctx.fillStyle = vgrad(ctx, 0, 330, [[0, 0x2a3c78], [0.5, 0xe0753a], [1, 0xffc061]]);
      ctx.fillRect(0, 0, 1024, 330);
      ctx.fillStyle = vgrad(ctx, 330, 512, [[0, 0xd88a4a], [1, 0x3a2a40]]);
      ctx.fillRect(0, 330, 1024, 182);
      ctx.fillStyle = '#ffe6a0';
      ctx.beginPath();
      ctx.arc(300, 330, 70, Math.PI, 0);
      ctx.fill();
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = 'rgba(255,230,160,' + (0.5 - i * 0.03) + ')';
        ctx.fillRect(300 - 70 + i * 4 + rng.next() * 6, 340 + i * 12, 140 - i * 8, 3);
      }
      yield;
      // beer glass
      const gx = 700;
      ctx.fillStyle = vgrad(ctx, 120, 470, [[0, 0xffd35a], [1, 0xd98a12]]);
      ctx.beginPath();
      ctx.moveTo(gx - 90, 140);
      ctx.lineTo(gx + 90, 140);
      ctx.lineTo(gx + 75, 470);
      ctx.lineTo(gx - 75, 470);
      ctx.closePath();
      ctx.fill();
      for (let i = 0; i < 30; i++) {
        ctx.fillStyle = 'rgba(255,255,255,' + (0.3 + rng.next() * 0.4) + ')';
        ctx.beginPath();
        ctx.arc(gx - 60 + rng.next() * 120, 180 + rng.next() * 280, 1.5 + rng.next() * 2.5, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = '#fbf7ec';
      for (let i = 0; i < 9; i++) {
        ctx.beginPath();
        ctx.arc(gx - 85 + i * 21, 140 + Math.sin(i * 1.7) * 8, 26, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = hgrad(ctx, gx - 90, gx + 90, [[0, 'rgba(255,255,255,0)'], [0.2, 'rgba(255,255,255,0.35)'], [0.3, 'rgba(255,255,255,0)'], [1, 'rgba(0,0,0,0.15)']]);
      ctx.fillRect(gx - 90, 160, 180, 310);
      yield;
      ctx.fillStyle = '#fff';
      ctx.font = '700 64px ' + FONT_SERIF;
      verticalText(ctx, '今夜は、夕凪。', 920, 40, 62, { family: FONT_SERIF, weight: '700' });
      headline(ctx, '夕凪ビール', 300, 110, 420, 96, '#fff', 'rgba(40,20,40,0.45)', FONT_SERIF);
      yield;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      fillTextFit(ctx, 'YUNAGI BEER  —  PREMIUM LAGER', 300, 200, 420, 26, { family: FONT_LATIN, weight: '600' });
      fillTextFit(ctx, 'お酒は二十歳になってから。', 200, 490, 300, 18, { family: FONT_SANS, weight: '400' });
    },
  },
  {
    title: 'ホシゾラ航空',
    brand: 'ホシゾラ航空',
    *draw(ctx, rng) {
      ctx.fillStyle = vgrad(ctx, 0, 512, [[0, 0x2f7fd8], [1, 0xbfe3ff]]);
      ctx.fillRect(0, 0, 1024, 512);
      for (let i = 0; i < 7; i++) cloud(ctx, rng.next() * 1024, 300 + rng.next() * 200, 40 + rng.next() * 50, 0.85);
      yield;
      // aircraft silhouette (white with navy tail)
      ctx.save();
      ctx.translate(700, 215);
      ctx.rotate(-0.16);
      ctx.fillStyle = '#f7f9fc';
      ctx.beginPath();
      ctx.ellipse(0, 0, 300, 34, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-40, 10);
      ctx.lineTo(90, 10);
      ctx.lineTo(-60, 170);
      ctx.lineTo(-120, 170);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-40, -10);
      ctx.lineTo(60, -10);
      ctx.lineTo(-20, -90);
      ctx.lineTo(-70, -90);
      ctx.closePath();
      ctx.fillStyle = '#dfe6ee';
      ctx.fill();
      ctx.fillStyle = '#1d2f6b';
      ctx.beginPath();
      ctx.moveTo(-230, -20);
      ctx.lineTo(-300, -150);
      ctx.lineTo(-250, -150);
      ctx.lineTo(-170, -25);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath();
      ctx.arc(-262, -110, 14, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#1d2f6b';
      for (let i = 0; i < 16; i++) ctx.fillRect(-160 + i * 22, -10, 9, 8);
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(-300, 6, 600, 28);
      ctx.restore();
      yield;
      headline(ctx, '空へ、もっと近く。', 230, 110, 400, 72, '#fff', 'rgba(20,50,110,0.45)');
      yield;
      logoTag(ctx, 'HOSHIZORA AIR', 70, 400, 300, 56, '#1d2f6b', '#fff');
      ctx.fillStyle = '#1d2f6b';
      fillTextFit(ctx, '無限空港から 毎日運航', 640, 430, 420, 40, { family: FONT_SANS });
    },
  },
  {
    title: '無限ヒルズ レジデンス',
    brand: 'ヤマビコ不動産',
    *draw(ctx, rng) {
      ctx.fillStyle = vgrad(ctx, 0, 512, [[0, 0x1b2346], [0.55, 0x8a4a6a], [1, 0xf0a060]]);
      ctx.fillRect(0, 0, 1024, 512);
      skyline(ctx, 0, 512, 1024, 220, 0x1a1c2c, rng, 'rgba(255,214,140,0.8)');
      yield;
      // tower
      ctx.fillStyle = hgrad(ctx, 600, 760, [[0, 0x2b3150], [0.5, 0x56608a], [1, 0x23283f]]);
      ctx.fillRect(600, 40, 160, 472);
      ctx.fillStyle = 'rgba(255,220,150,0.85)';
      for (let y = 60; y < 500; y += 16) for (let x = 610; x < 750; x += 14) if (rng.chance(0.55)) ctx.fillRect(x, y, 9, 9);
      yield;
      ctx.fillStyle = 'rgba(10,12,24,0.55)';
      ctx.fillRect(0, 60, 560, 250);
      headline(ctx, '丘の上の、新しい毎日。', 280, 140, 500, 64, '#fff', null, FONT_SERIF);
      yield;
      ctx.fillStyle = '#e8c66a';
      fillTextFit(ctx, '無限ヒルズ レジデンス', 280, 220, 480, 48, { family: FONT_SERIF, weight: '700' });
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      fillTextFit(ctx, 'モデルルーム公開中  0120-000-000', 280, 280, 460, 24, { family: FONT_SANS, weight: '500' });
    },
  },
  {
    title: '映画「夜明けの港」',
    brand: 'ムゲン映画',
    *draw(ctx, rng) {
      ctx.fillStyle = vgrad(ctx, 0, 512, [[0, 0x0c1a24], [0.65, 0x1d4a55], [1, 0xe0905a]]);
      ctx.fillRect(0, 0, 1024, 512);
      ctx.fillStyle = 'rgba(255,200,140,0.5)';
      ctx.beginPath();
      ctx.arc(560, 440, 90, Math.PI, 0);
      ctx.fill();
      // harbour cranes silhouette
      ctx.strokeStyle = '#081016';
      ctx.fillStyle = '#081016';
      ctx.lineWidth = 8;
      for (const x of [380, 700, 860]) {
        ctx.beginPath();
        ctx.moveTo(x, 470);
        ctx.lineTo(x + 20, 230);
        ctx.lineTo(x + 40, 470);
        ctx.moveTo(x - 120, 240);
        ctx.lineTo(x + 140, 240);
        ctx.stroke();
      }
      ctx.fillRect(0, 440, 1024, 72);
      yield;
      // two figures
      for (const [x, s] of [[200, 1], [255, 0.92]]) {
        ctx.beginPath();
        ctx.arc(x, 300 - 80 * s, 22 * s, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - 34 * s, 440);
        ctx.lineTo(x - 28 * s, 300 - 52 * s);
        ctx.quadraticCurveTo(x, 300 - 62 * s, x + 28 * s, 300 - 52 * s);
        ctx.lineTo(x + 34 * s, 440);
        ctx.fill();
      }
      yield;
      ctx.fillStyle = '#f4ede0';
      verticalText(ctx, '夜明けの港', 120, 60, 72, { family: FONT_SERIF, weight: '700' });
      ctx.fillStyle = 'rgba(244,237,224,0.85)';
      fillTextFit(ctx, 'THE HARBOR AT DAWN', 760, 80, 400, 34, { family: FONT_LATIN, weight: '300' });
      fillTextFit(ctx, '近日公開', 760, 130, 200, 40, { family: FONT_SERIF, weight: '700' });
      fillTextFit(ctx, '監督 千鳥 真  主演 風見 遥 / 白波 陸', 760, 480, 420, 20, { family: FONT_SANS, weight: '400' });
    },
  },
  {
    title: 'ムゲン麺',
    brand: 'ムゲン麺',
    *draw(ctx, rng) {
      ctx.fillStyle = '#f6c824';
      ctx.fillRect(0, 0, 1024, 512);
      sunburst(ctx, 720, 280, 800, 28, 'rgba(255,255,255,0.18)');
      yield;
      // cup
      ctx.fillStyle = hgrad(ctx, 600, 860, [[0, 0xcfd3d8], [0.35, 0xffffff], [1, 0xb9bec6]]);
      ctx.beginPath();
      ctx.moveTo(580, 170);
      ctx.lineTo(880, 170);
      ctx.lineTo(850, 470);
      ctx.lineTo(610, 470);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#d6302c';
      ctx.beginPath();
      ctx.moveTo(590, 250);
      ctx.lineTo(870, 250);
      ctx.lineTo(860, 350);
      ctx.lineTo(600, 350);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      fillTextFit(ctx, 'ムゲン麺', 730, 300, 240, 70, { family: FONT_SANS });
      ctx.fillStyle = '#e8e2d4';
      ctx.beginPath();
      ctx.ellipse(730, 170, 150, 26, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      for (const x of [680, 740, 800]) {
        ctx.beginPath();
        ctx.moveTo(x, 140);
        ctx.bezierCurveTo(x - 30, 100, x + 30, 70, x, 30);
        ctx.stroke();
      }
      yield;
      headline(ctx, '3分で、しあわせ。', 290, 180, 500, 100, '#d6302c', '#fff');
      yield;
      logoTag(ctx, 'しょうゆ味', 120, 300, 200, 60, '#d6302c', '#fff', FONT_SANS);
      logoTag(ctx, 'シーフード', 340, 300, 200, 60, '#1d5fb0', '#fff', FONT_SANS);
      ctx.fillStyle = '#5a3a10';
      fillTextFit(ctx, 'コトブキ製菓', 200, 470, 220, 30, { family: FONT_SANS });
    },
  },
  {
    title: 'ヒノデ自動車 SORA',
    brand: 'ヒノデ自動車',
    *draw(ctx, rng) {
      ctx.fillStyle = vgrad(ctx, 0, 512, [[0, 0xdfe7ee], [0.62, 0xf6f8fa], [0.63, 0x9aa3ad], [1, 0x5d6670]]);
      ctx.fillRect(0, 0, 1024, 512);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 3;
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(0, 360 + i * 20);
        ctx.lineTo(1024, 340 + i * 26);
        ctx.stroke();
      }
      yield;
      // car side silhouette
      ctx.save();
      ctx.translate(640, 330);
      ctx.fillStyle = vgrad(ctx, -110, 40, [[0, 0x2a6fd0], [0.5, 0x1a4a98], [1, 0x0e2a5c]]);
      ctx.beginPath();
      ctx.moveTo(-300, 20);
      ctx.lineTo(-290, -30);
      ctx.quadraticCurveTo(-260, -50, -170, -58);
      ctx.quadraticCurveTo(-100, -120, 0, -122);
      ctx.quadraticCurveTo(110, -120, 170, -60);
      ctx.quadraticCurveTo(280, -50, 300, -10);
      ctx.lineTo(300, 20);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(20,30,45,0.85)';
      ctx.beginPath();
      ctx.moveTo(-140, -60);
      ctx.quadraticCurveTo(-90, -108, 0, -110);
      ctx.quadraticCurveTo(90, -108, 140, -60);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(-280, -26, 560, 4);
      for (const x of [-180, 180]) {
        ctx.fillStyle = '#16171a';
        ctx.beginPath();
        ctx.arc(x, 20, 52, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#b9bec6';
        ctx.beginPath();
        ctx.arc(x, 20, 30, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      yield;
      headline(ctx, 'どこまでも、静かに。', 300, 110, 520, 70, '#1d2430');
      yield;
      ctx.fillStyle = '#1a4a98';
      fillTextFit(ctx, 'NEW  SORA', 300, 190, 360, 60, { family: FONT_LATIN, weight: '800' });
      ctx.fillStyle = '#1d2430';
      fillTextFit(ctx, 'ヒノデ自動車', 880, 470, 220, 34, { family: FONT_SANS });
    },
  },
];

function billboardGen(idx) {
  return function* billboard(key, seed) {
    const { c, ctx, W, k } = refCanvas(1024, 512);
    const rng = new RNG(seed);
    ctx.save();
    ctx.scale(k, k);
    const it = BILLBOARDS[idx].draw(ctx, rng);
    while (!it.next().done) {
      flush(ctx);
      yield;
    }
    ctx.restore();
    yield;
    // vinyl print: slight weathering + frame
    grain(ctx, 0, 0, W, W / 2, rng, 0.05);
    ctx.fillStyle = vgrad(ctx, 0, W / 2, [[0, 'rgba(255,255,255,0.05)'], [0.8, 'rgba(0,0,0,0)'], [1, 'rgba(40,30,20,0.18)']]);
    ctx.fillRect(0, 0, W, W / 2);
    ctx.strokeStyle = '#2a2b2f';
    ctx.lineWidth = Math.max(2, W * 0.008);
    ctx.strokeRect(0, 0, W, W / 2);
    flush(ctx);
    return { map: c, meta: {} };
  };
}

// ---------------------------------------------------------------------------------------------
// graffiti (alpha decals, 512 × 256 units)
// ---------------------------------------------------------------------------------------------

const GRAFFITI = [
  { tag: 'MGN', fill: [0xff4fa3, 0xffb14a], outline: 0x161616, second: 0xffffff, drips: true, stars: true },
  { tag: 'KAZE', fill: [0xd8dbe0, 0xa9aeb6], outline: 0x111111, second: null, drips: false, throwup: true },
  { tag: 'YORU', fill: [0x3fe0ff, 0x2a5cff], outline: 0xffd23f, second: 0x161616, drips: true },
  { tag: 'ムゲン', fill: [0x5dff7a, 0x1f9a4a], outline: 0x161616, second: 0xffffff, drips: true, kana: true },
];

function* graffitiGen(key, seed, idx) {
  const { c, ctx, W, k } = refCanvas(512, 256);
  const g = GRAFFITI[idx];
  const rng = new RNG(seed);
  ctx.clearRect(0, 0, W, W / 2);
  ctx.scale(k, k);
  const chars = Array.from(g.tag);
  const fam = g.kana ? FONT_SANS : FONT_LATIN;
  const px = g.kana ? 120 : 150;
  ctx.font = (g.kana ? '900 ' : 'italic 900 ') + px + 'px ' + fam;
  const widths = chars.map((ch) => ctx.measureText(ch).width * 0.92);
  const total = widths.reduce((a, b) => a + b, 0);
  const sc = Math.min(1, 430 / total);
  const L = [];
  let x = 256 - (total * sc) / 2;
  for (let i = 0; i < chars.length; i++) {
    L.push({ ch: chars[i], x: x + (widths[i] * sc) / 2, y: 140 + (rng.next() - 0.5) * 24, r: (rng.next() - 0.5) * 0.3, sx: sc * (0.95 + rng.next() * 0.15), sy: sc * (1 + rng.next() * 0.25) });
    x += widths[i] * sc;
  }
  const pass = (fn) => {
    for (const l of L) {
      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(l.r);
      ctx.scale(l.sx, l.sy);
      ctx.font = (g.kana ? '900 ' : 'italic 900 ') + px + 'px ' + fam;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      fn(l);
      ctx.restore();
    }
  };
  // overspray haze
  for (const l of L) {
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = css(g.fill[i % 2], 0.06 + rng.next() * 0.08);
      ctx.beginPath();
      ctx.arc(l.x + rng.gauss(0, 40), l.y + rng.gauss(0, 34), 0.8 + rng.next() * 2.2, 0, TAU);
      ctx.fill();
    }
  }
  yield;
  // 3D drop shadow in the outline colour
  pass((l) => {
    ctx.fillStyle = css(g.outline);
    ctx.strokeStyle = css(g.outline);
    ctx.lineWidth = 22;
    ctx.strokeText(l.ch, 7, 8);
    ctx.fillText(l.ch, 7, 8);
  });
  if (g.second !== null) {
    pass((l) => {
      ctx.strokeStyle = css(g.second);
      ctx.lineWidth = 16;
      ctx.strokeText(l.ch, 0, 0);
    });
  }
  pass((l) => {
    ctx.strokeStyle = css(g.outline);
    ctx.lineWidth = g.second === null ? 10 : 7;
    ctx.strokeText(l.ch, 0, 0);
  });
  flush(ctx);
  yield;
  // fills: two-tone gradient with a hard split
  pass((l) => {
    const gr = ctx.createLinearGradient(0, -px * 0.4, 0, px * 0.4);
    gr.addColorStop(0, css(mixHex(g.fill[0], 0xffffff, 0.15)));
    gr.addColorStop(0.48, css(g.fill[0]));
    gr.addColorStop(0.52, css(g.fill[1]));
    gr.addColorStop(1, css(shade(g.fill[1], 0.8)));
    ctx.fillStyle = gr;
    ctx.fillText(l.ch, 0, 0);
    // highlight sparkles on the upper-left
    ctx.globalCompositeOperation = 'source-atop';
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-px * 0.25, -px * 0.22);
    ctx.lineTo(-px * 0.1, -px * 0.3);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  });
  flush(ctx);
  yield;
  if (g.drips) {
    for (let i = 0; i < 9; i++) {
      const l = L[rng.int(L.length)];
      const dx = l.x + (rng.next() - 0.5) * 50;
      const dy = l.y + 40 + rng.next() * 12;
      const len = 14 + rng.next() * 50;
      ctx.strokeStyle = css(g.fill[1]);
      ctx.lineWidth = 2.5 + rng.next() * 2.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + (rng.next() - 0.5) * 2, dy + len);
      ctx.stroke();
      ctx.fillStyle = css(g.fill[1]);
      ctx.beginPath();
      ctx.arc(dx, dy + len, ctx.lineWidth * 0.8, 0, TAU);
      ctx.fill();
    }
  }
  if (g.stars) {
    for (let i = 0; i < 4; i++) {
      const sx = 40 + rng.next() * 440;
      const sy = 30 + rng.next() * 40;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx - 10, sy);
      ctx.lineTo(sx + 10, sy);
      ctx.moveTo(sx, sy - 10);
      ctx.lineTo(sx, sy + 10);
      ctx.stroke();
    }
  }
  // marker tag scribble in the corner
  ctx.save();
  ctx.translate(410, 226);
  ctx.rotate(-0.1);
  ctx.fillStyle = 'rgba(20,20,24,0.85)';
  ctx.font = 'italic 700 22px ' + FONT_LATIN;
  ctx.fillText(['ⓒMC', 'SORA', 'K-7', '2026'][idx % 4].replace('ⓒ', ''), 0, 0);
  ctx.restore();
  // weathering: knock out random specks (paint flaking)
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = 'rgba(0,0,0,' + (0.15 + rng.next() * 0.5) + ')';
    ctx.fillRect(rng.next() * 512, rng.next() * 256, 0.8 + rng.next() * 1.8, 0.8 + rng.next() * 1.5);
  }
  ctx.globalCompositeOperation = 'source-over';
  flush(ctx);
  return { map: c, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// poster_atlas — 6 × 2 grid of paper posters (1024 × 512)
// ---------------------------------------------------------------------------------------------

const POSTERS = [
  ['夏祭り', '8.15 SAT', 0x1d2f6b, 0xffd23f, 'fireworks'],
  ['花火大会', '無限港 臨海公園', 0x0c1030, 0xff4fa3, 'fireworks'],
  ['スタッフ募集', '時給 1,200円〜', 0xfbfaf6, 0xd6302c, 'bars'],
  ['古本市', '無限中央公園', 0xf2e6c8, 0x6b4a2c, 'books'],
  ['LIVE', 'MUGEN HALL 19:00', 0x17171b, 0x3fe0ff, 'circles'],
  ['防災訓練', '9月1日(日) 10時', 0xfbfaf6, 0x1f7a4d, 'bars'],
  ['ジャズの夕べ', '月見珈琲', 0x3a2a20, 0xe8c66a, 'circles'],
  ['大売出し', '全品 20% OFF', 0xd6302c, 0xffffff, 'burst'],
  ['献血のお願い', '無限駅前広場', 0xfbfaf6, 0xc0392b, 'drop'],
  ['ラジオ体操', '毎朝 6:30', 0x8fd0e8, 0x173a55, 'sun'],
  ['写真展', '港と光', 0x1b1b1f, 0xf4ede0, 'frame'],
  ['盆踊り', '旧市街 神社境内', 0xf6e7c8, 0xb5352f, 'lanterns'],
];

function posterArt(ctx, w, h, kind, fg, bg, rng) {
  ctx.save();
  if (kind === 'fireworks') {
    for (let i = 0; i < 4; i++) {
      const cx = w * (0.2 + rng.next() * 0.6);
      const cy = h * (0.3 + rng.next() * 0.25);
      const r = w * (0.12 + rng.next() * 0.14);
      const col = [fg, 0xff4fa3, 0x3fe0ff, 0xffffff][i % 4];
      ctx.strokeStyle = css(col, 0.9);
      ctx.lineWidth = 1.5;
      for (let a = 0; a < 18; a++) {
        const t = (a / 18) * TAU;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(t) * r * 0.25, cy + Math.sin(t) * r * 0.25);
        ctx.lineTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r);
        ctx.stroke();
      }
    }
  } else if (kind === 'bars') {
    ctx.fillStyle = css(fg, 0.85);
    for (let i = 0; i < 6; i++) ctx.fillRect(w * 0.15, h * (0.32 + i * 0.06), w * (0.4 + rng.next() * 0.3), h * 0.022);
  } else if (kind === 'books') {
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = css([0x8a2a12, 0x1d3f72, 0x2f7d4f, 0xb5862f][i % 4]);
      ctx.fillRect(w * (0.14 + i * 0.09), h * (0.3 + rng.next() * 0.06), w * 0.075, h * 0.24);
    }
  } else if (kind === 'circles') {
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = css(fg, 0.3 + i * 0.12);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.42, w * (0.1 + i * 0.07), 0, TAU);
      ctx.stroke();
    }
  } else if (kind === 'burst') {
    sunburst(ctx, w / 2, h * 0.45, w, 16, 'rgba(255,255,255,0.18)');
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const r = i % 2 ? w * 0.22 : w * 0.32;
      const a = (i / 24) * TAU;
      ctx.lineTo(w / 2 + Math.cos(a) * r, h * 0.45 + Math.sin(a) * r);
    }
    ctx.fill();
  } else if (kind === 'drop') {
    ctx.fillStyle = css(fg);
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.26);
    ctx.bezierCurveTo(w * 0.7, h * 0.42, w * 0.72, h * 0.55, w / 2, h * 0.58);
    ctx.bezierCurveTo(w * 0.28, h * 0.55, w * 0.3, h * 0.42, w / 2, h * 0.26);
    ctx.fill();
  } else if (kind === 'sun') {
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.44, w * 0.18, 0, TAU);
    ctx.fill();
    sunburst(ctx, w / 2, h * 0.44, w * 0.4, 12, 'rgba(255,210,63,0.5)');
  } else if (kind === 'frame') {
    ctx.strokeStyle = css(fg, 0.8);
    ctx.lineWidth = 2;
    ctx.strokeRect(w * 0.15, h * 0.24, w * 0.7, h * 0.36);
    skyline(ctx, w * 0.16, h * 0.6, w * 0.68, h * 0.2, 0x3a3f4a, rng, null);
  } else {
    for (let i = 0; i < 5; i++) {
      const x = w * (0.14 + i * 0.18);
      ctx.fillStyle = css(fg);
      ctx.beginPath();
      ctx.ellipse(x, h * 0.36, w * 0.06, h * 0.05, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = css(fg, 0.6);
      ctx.beginPath();
      ctx.moveTo(x - w * 0.09, h * 0.3);
      ctx.lineTo(x + w * 0.09, h * 0.3);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function* posterAtlas(key, seed) {
  const { c, ctx, W, k } = refCanvas(1024, 512);
  const rng = new RNG(seed);
  ctx.fillStyle = '#d8d2c4';
  ctx.fillRect(0, 0, W, W / 2);
  const cw = W / 6;
  const ch = W / 4;
  for (let i = 0; i < POSTERS.length; i++) {
    const [title, sub, bg, fg, art] = POSTERS[i];
    const x = (i % 6) * cw;
    const y = Math.floor(i / 6) * ch;
    ctx.save();
    ctx.translate(x, y);
    const m = cw * 0.03;
    ctx.beginPath();
    ctx.rect(m, m, cw - 2 * m, ch - 2 * m);
    ctx.clip();
    ctx.translate(m, m);
    const w = cw - 2 * m;
    const h = ch - 2 * m;
    ctx.fillStyle = css(bg);
    ctx.fillRect(0, 0, w, h);
    posterArt(ctx, w, h, art, fg, bg, rng);
    ctx.fillStyle = css(fg);
    if (i % 3 === 1) {
      ctx.save();
      verticalText(ctx, title, w * 0.84, h * 0.06, Math.min(w * 0.18, (h * 0.5) / Array.from(title).length), { family: FONT_SERIF });
      ctx.restore();
    } else fillTextFit(ctx, title, w / 2, h * 0.14, w * 0.86, h * 0.13, { family: i % 2 ? FONT_SERIF : FONT_SANS });
    fillTextFit(ctx, sub, w / 2, h * 0.7, w * 0.84, h * 0.07, { family: isLatin(sub) ? FONT_LATIN : FONT_SANS, weight: '700' });
    ctx.fillStyle = css(fg, 0.55);
    for (let l = 0; l < 3; l++) ctx.fillRect(w * 0.15, h * (0.8 + l * 0.04), w * (0.5 + ((l * 37) % 23) / 100), Math.max(1, h * 0.012));
    // age: sun fade + paper grain + creases
    ctx.fillStyle = 'rgba(250,240,215,' + (0.06 + rng.next() * 0.14) + ')';
    ctx.fillRect(0, 0, w, h);
    grain(ctx, 0, 0, w, h, rng, 0.08);
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h * (0.3 + rng.next() * 0.4));
    ctx.lineTo(w, h * (0.3 + rng.next() * 0.4));
    ctx.stroke();
    ctx.restore();
    // tape corners
    ctx.fillStyle = 'rgba(235,230,205,0.75)';
    for (const [tx, ty] of [[x + m, y + m], [x + cw - m, y + m]]) {
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(tx === x + m ? -0.7 : 0.7);
      ctx.fillRect(-cw * 0.08, -cw * 0.025, cw * 0.16, cw * 0.05);
      ctx.restore();
    }
    flush(ctx);
    yield;
  }
  return { map: c, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// plate — licence plate atlas (4 × 4 grid of 2:1 plates, embossed normal map)
// ---------------------------------------------------------------------------------------------

const PLATE_SPECS = (() => {
  const rng = new RNG(0x91a7e);
  const kinds = ['private', 'private', 'private', 'private', 'private', 'private', 'private', 'private', 'kei', 'kei', 'kei', 'kei', 'commercial', 'commercial', 'kei_commercial', 'rental'];
  return kinds.map((kd) => plateSpec(rng, kd));
})();

function* plateAtlas(key, seed) {
  const { c, ctx, W, k } = refCanvas(1024, 512);
  const hc = makeCanvas(W, W / 2);
  const hx = hc.getContext('2d');
  hx.fillStyle = '#000';
  hx.fillRect(0, 0, W, W / 2);
  ctx.fillStyle = '#202020';
  ctx.fillRect(0, 0, W, W / 2);
  const cw = W / 4;
  const ch = W / 8;
  for (let i = 0; i < PLATE_SPECS.length; i++) {
    const x = (i % 4) * cw;
    const y = Math.floor(i / 4) * ch;
    const m = cw * 0.02;
    ctx.save();
    ctx.translate(x + m, y + m);
    drawPlateSpec(ctx, cw - 2 * m, ch - 2 * m, PLATE_SPECS[i]);
    ctx.restore();
    // height: plate body + raised rim and characters (same drawing in grey on black)
    hx.save();
    hx.translate(x + m, y + m);
    const sp = Object.assign({}, PLATE_SPECS[i], { kind: 'private' });
    const pw = cw - 2 * m;
    const ph = ch - 2 * m;
    hx.fillStyle = '#606060';
    rrect(hx, 0, 0, pw, ph, ph * 0.08);
    hx.fill();
    hx.fillStyle = '#808080';
    rrect(hx, ph * 0.03, ph * 0.03, pw - ph * 0.06, ph - ph * 0.06, ph * 0.07);
    hx.fill();
    hx.strokeStyle = '#c0c0c0';
    hx.lineWidth = Math.max(1, ph * 0.022);
    rrect(hx, ph * 0.06, ph * 0.06, pw - ph * 0.12, ph - ph * 0.12, ph * 0.05);
    hx.stroke();
    hx.fillStyle = '#c0c0c0';
    fillTextFit(hx, sp.region + ' ' + sp.cls, pw / 2, ph * 0.27, pw * 0.46, ph * 0.24, { family: FONT_SANS, weight: '700' });
    fillTextFit(hx, sp.kana, pw * 0.13, ph * 0.68, pw * 0.12, ph * 0.24, { family: FONT_SANS, weight: '700' });
    fillTextFit(hx, sp.serial, pw * 0.58, ph * 0.66, pw * 0.72, ph * 0.52, { family: FONT_LATIN, weight: '700', squeeze: 0.5 });
    hx.restore();
    flush(ctx);
    flush(hx);
    yield;
  }
  const normalMap = yield* rectNormal(hc, 3);
  return { map: c, normalMap, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// vending machines (512 × 1024 units ≈ 1.0 × 1.83 m front)
// ---------------------------------------------------------------------------------------------

const VENDING = [
  { brand: 'ムゲン飲料', roma: 'MUGEN DRINKS', body: 0xc8202a, trim: 0xffffff, accent: 0xffd23f },
  { brand: 'あおば', roma: 'AOBA BEVERAGE', body: 0x1f5fb0, trim: 0xffffff, accent: 0x5dd0ff },
  { brand: 'KAZAMI', roma: 'KAZAMI COFFEE & TEA', body: 0xeeeeea, trim: 0x2a2b30, accent: 0x2f7d4f },
];
const DRINKS = [
  [0x2f7d4f, 'tea', '緑茶'],
  [0x6b3f22, 'can', 'COFFEE'],
  [0xd2202a, 'can', 'COLA'],
  [0x3a9bd8, 'pet', '天然水'],
  [0x1d5fb0, 'pet', 'SPORTS'],
  [0xf29a1f, 'can', 'ORANGE'],
  [0xc9a77a, 'pet', 'ミルクティー'],
  [0x1a1a1a, 'can', 'ENERGY'],
  [0xe8e2d4, 'can', 'カフェオレ'],
  [0x8fbf3a, 'pet', 'むぎ茶'],
  [0xd84a7a, 'can', 'PEACH'],
  [0x6a4a9a, 'can', 'GRAPE'],
];

function* vendingGen(key, seed, idx) {
  const v = VENDING[idx];
  const W = texSize(512);
  const k = W / 512;
  const H = W * 2;
  const rng = new RNG(seed);
  const c = makeCanvas(W, H);
  const e = makeCanvas(W, H);
  const hc = makeCanvas(W, H);
  const oc = makeCanvas(W, H);
  const cx = c.getContext('2d');
  const ex = e.getContext('2d');
  const hx = hc.getContext('2d');
  const ox = oc.getContext('2d');
  for (const x of [cx, ex, hx, ox]) x.scale(k, k);
  const R = (x, y, w, h, col, glow, ht, rough, metal) => {
    if (col !== null) {
      cx.fillStyle = typeof col === 'string' ? col : css(col);
      cx.fillRect(x, y, w, h);
    }
    if (glow !== undefined && glow !== null) {
      ex.fillStyle = typeof glow === 'string' ? glow : css(glow);
      ex.fillRect(x, y, w, h);
    }
    if (ht !== undefined && ht !== null) {
      hx.fillStyle = 'rgb(' + ht + ',' + ht + ',' + ht + ')';
      hx.fillRect(x, y, w, h);
    }
    if (rough !== undefined && rough !== null) {
      ox.fillStyle = 'rgb(255,' + Math.round(rough * 255) + ',' + Math.round((metal || 0) * 255) + ')';
      ox.fillRect(x, y, w, h);
    }
  };
  // body
  ex.fillStyle = '#000';
  ex.fillRect(0, 0, 512, 1024);
  R(0, 0, 512, 1024, null, null, 128, 0.42, 0.1);
  cx.fillStyle = hgrad(cx, 0, 512, [[0, shade(v.body, 0.82)], [0.08, v.body], [0.92, v.body], [1, shade(v.body, 0.78)]]);
  cx.fillRect(0, 0, 512, 1024);
  // header (lit)
  R(24, 22, 464, 84, v.trim, null, 150, 0.3, 0);
  ex.fillStyle = css(shade(v.trim, 0.9));
  ex.fillRect(24, 22, 464, 84);
  cx.fillStyle = css(v.body);
  fillTextFit(cx, v.brand, 256, 56, 380, 52, { family: isLatin(v.brand) ? FONT_LATIN : FONT_SANS });
  ex.fillStyle = css(v.body);
  fillTextFit(ex, v.brand, 256, 56, 380, 52, { family: isLatin(v.brand) ? FONT_LATIN : FONT_SANS });
  cx.fillStyle = css(v.body, 0.8);
  fillTextFit(cx, v.roma, 256, 92, 300, 16, { family: FONT_LATIN, weight: '600' });
  flush(cx);
  yield;
  // display window: 3 shelves of dummies, price strips and buttons
  const wx = 24;
  const wy = 120;
  const ww = 464;
  const wh = 470;
  R(wx - 6, wy - 6, ww + 12, wh + 12, 0x2a2b30, null, 150, 0.4, 0.5);
  R(wx, wy, ww, wh, null, null, 70, 0.06, 0);
  cx.fillStyle = vgrad(cx, wy, wy + wh, [[0, 0xf4f6f8], [1, 0xd8dde2]]);
  cx.fillRect(wx, wy, ww, wh);
  ex.fillStyle = vgrad(ex, wy, wy + wh, [[0, 0xe8ecf0], [1, 0xb8c0c8]]);
  ex.fillRect(wx, wy, ww, wh);
  const rows = 3;
  const per = 8;
  const rh = wh / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = wy + r * rh;
    for (let i = 0; i < per; i++) {
      const d = DRINKS[(r * 5 + i * 7 + idx * 3) % DRINKS.length];
      const iw = ww / per;
      const x0 = wx + i * iw;
      const ih = rh * 0.62;
      const pw = iw * (d[1] === 'can' ? 0.66 : 0.6);
      const px = x0 + (iw - pw) / 2;
      const py = y0 + rh * 0.08 + (d[1] === 'can' ? ih * 0.22 : 0);
      for (const ctx of [cx, ex]) {
        if (d[1] === 'can') can(ctx, px, py, pw, ih * 0.78, d[0], null);
        else bottle(ctx, px, py, pw, ih, d[0], 0xf4f4f4, null);
        ctx.fillStyle = css(d[0] === 0x1a1a1a ? 0xffd23f : 0xffffff);
        ctx.save();
        ctx.translate(px + pw / 2, py + ih * 0.5);
        ctx.rotate(-Math.PI / 2);
        fillTextFit(ctx, d[2], 0, 0, ih * 0.5, pw * 0.38, { family: isLatin(d[2]) ? FONT_LATIN : FONT_SANS });
        ctx.restore();
      }
      // price strip + button
      const sy = y0 + rh * 0.74;
      R(x0 + 3, sy, iw - 6, rh * 0.1, 0x101114, 0x050505, 110, 0.3, 0);
      const price = [100, 120, 130, 150, 160, 180][(r + i * 3 + idx) % 6];
      cx.fillStyle = '#ff4030';
      fillTextFit(cx, String(price), x0 + iw / 2, sy + rh * 0.05, iw * 0.7, rh * 0.075, { family: FONT_LATIN, weight: '700' });
      ex.fillStyle = '#ff4030';
      fillTextFit(ex, String(price), x0 + iw / 2, sy + rh * 0.05, iw * 0.7, rh * 0.075, { family: FONT_LATIN, weight: '700' });
      const sold = rng.chance(0.08);
      const bcol = sold ? 0xd82020 : 0x30d060;
      R(x0 + iw * 0.25, sy + rh * 0.12, iw * 0.5, rh * 0.07, 0x2a2b30, null, 170, 0.35, 0);
      R(x0 + iw * 0.3, sy + rh * 0.135, iw * 0.4, rh * 0.04, shade(bcol, 0.8), bcol, 180, 0.25, 0);
    }
    // shelf lip
    R(wx, y0 + rh * 0.705, ww, 4, 0x9aa0a8, 0x3a3e44, 120, 0.4, 0.6);
    flush(cx);
    flush(ex);
    yield;
  }
  // glass reflection
  cx.save();
  cx.beginPath();
  cx.rect(wx, wy, ww, wh);
  cx.clip();
  cx.fillStyle = 'rgba(255,255,255,0.12)';
  cx.beginPath();
  cx.moveTo(wx + ww * 0.55, wy);
  cx.lineTo(wx + ww * 0.85, wy);
  cx.lineTo(wx + ww * 0.45, wy + wh);
  cx.lineTo(wx + ww * 0.15, wy + wh);
  cx.fill();
  cx.restore();
  // middle panel: ad on the left, payment panel on the right
  const my = 610;
  R(24, my, 300, 170, null, null, 140, 0.25, 0);
  cx.fillStyle = vgrad(cx, my, my + 170, [[0, v.accent], [1, shade(v.accent, 0.7)]]);
  cx.fillRect(24, my, 300, 170);
  ex.fillStyle = vgrad(ex, my, my + 170, [[0, shade(v.accent, 0.85)], [1, shade(v.accent, 0.55)]]);
  ex.fillRect(24, my, 300, 170);
  for (const ctx of [cx, ex]) {
    can(ctx, 220, my + 20, 70, 130, DRINKS[idx * 2][0], null);
    ctx.fillStyle = '#fff';
    fillTextFit(ctx, ['つめた〜い', 'あったか〜い', 'ほっと、ひと息。'][idx], 115, my + 60, 170, 36, { family: FONT_SANS });
    fillTextFit(ctx, ['新商品', 'ICE & HOT', 'NEW'][idx], 115, my + 120, 150, 28, { family: FONT_SANS });
  }
  R(340, my, 148, 170, 0x3a3b40, null, 145, 0.45, 0.6);
  R(352, my + 14, 124, 34, 0x0a120c, 0x0a120c, 120, 0.15, 0);
  cx.fillStyle = '#58ff7a';
  fillTextFit(cx, '0', 452, my + 31, 30, 26, { family: FONT_LATIN, weight: '400' });
  ex.fillStyle = '#58ff7a';
  fillTextFit(ex, '0', 452, my + 31, 30, 26, { family: FONT_LATIN, weight: '400' });
  R(362, my + 62, 40, 60, 0x9aa0a8, null, 165, 0.35, 0.9);
  R(377, my + 70, 10, 44, 0x111111, null, 90, 0.5, 0);
  R(414, my + 62, 62, 22, 0x9aa0a8, null, 165, 0.35, 0.9);
  R(420, my + 70, 50, 5, 0x111111, null, 90, 0.5, 0);
  R(420, my + 98, 50, 50, 0x2a2b30, 0x10203a, 150, 0.3, 0);
  cx.fillStyle = '#7fb8ff';
  fillTextFit(cx, 'IC', 445, my + 123, 40, 24, { family: FONT_LATIN });
  ex.fillStyle = '#5a90e0';
  fillTextFit(ex, 'IC', 445, my + 123, 40, 24, { family: FONT_LATIN });
  R(362, my + 132, 40, 26, 0xb5352f, null, 175, 0.35, 0);
  flush(cx);
  flush(ex);
  yield;
  // dispenser bay
  const by = 800;
  R(40, by, 432, 150, shade(v.body, 0.85), null, 130, 0.4, 0.1);
  R(60, by + 30, 392, 100, 0x15161a, null, 30, 0.5, 0);
  cx.fillStyle = vgrad(cx, by + 30, by + 130, [[0, 0x2a2b30], [1, 0x0b0b0d]]);
  cx.fillRect(60, by + 30, 392, 100);
  R(60, by + 30, 392, 8, 0x4a4b50, null, 70, 0.4, 0.4);
  cx.fillStyle = css(v.body === 0xeeeeea ? 0x2a2b30 : 0xffffff);
  fillTextFit(cx, 'とりだし口', 256, by + 15, 160, 18, { family: FONT_SANS, weight: '600' });
  // plinth + vents
  R(0, 970, 512, 54, 0x2a2b30, null, 110, 0.6, 0.2);
  for (let x = 40; x < 472; x += 16) R(x, 985, 8, 24, 0x0d0d10, null, 60, 0.6, 0);
  // panel seams, stickers, scuffs
  cx.strokeStyle = 'rgba(0,0,0,0.35)';
  cx.lineWidth = 2;
  cx.strokeRect(8, 8, 496, 954);
  cx.fillStyle = '#fff';
  cx.fillRect(400, 940, 70, 18);
  cx.fillStyle = '#333';
  fillTextFit(cx, '管理番号 ' + (100 + rng.int(900)), 435, 949, 64, 12, { family: FONT_SANS, weight: '400' });
  grain(cx, 0, 0, 512, 1024, rng, 0.04);
  cx.fillStyle = vgrad(cx, 700, 1024, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(50,40,30,0.18)']]);
  cx.fillRect(0, 700, 512, 324);
  flush(cx);
  flush(ex);
  flush(hx);
  flush(ox);
  yield;
  const normalMap = yield* rectNormal(hc, 2.5);
  return { map: c, normalMap, roughnessMap: oc, emissiveMap: e, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// traffic_signs — Japanese-style regulatory / warning signs on transparent background
// ---------------------------------------------------------------------------------------------

const TS_RED = 0xd0202a;
const TS_BLUE = 0x1d4fa8;
const TS_YELLOW = 0xf2c41d;
const TS_LIST = [
  // [name, w, h, shape, metres w, metres h]
  ['stop', 144, 128, 'triangle_down', 0.8, 0.7],
  ['slow', 144, 128, 'triangle_down', 0.8, 0.7],
  ['speed_30', 128, 128, 'circle', 0.6, 0.6],
  ['speed_40', 128, 128, 'circle', 0.6, 0.6],
  ['speed_50', 128, 128, 'circle', 0.6, 0.6],
  ['speed_60', 128, 128, 'circle', 0.6, 0.6],
  ['speed_80', 128, 128, 'circle', 0.6, 0.6],
  ['no_entry', 128, 128, 'circle', 0.6, 0.6],
  ['road_closed', 128, 128, 'circle', 0.6, 0.6],
  ['no_parking', 128, 128, 'circle', 0.6, 0.6],
  ['no_stopping', 128, 128, 'circle', 0.6, 0.6],
  ['no_uturn', 128, 128, 'circle', 0.6, 0.6],
  ['dir_straight', 128, 128, 'circle', 0.6, 0.6],
  ['dir_left', 128, 128, 'circle', 0.6, 0.6],
  ['dir_right', 128, 128, 'circle', 0.6, 0.6],
  ['pedestrian_only', 128, 128, 'circle', 0.6, 0.6],
  ['bus', 128, 128, 'circle', 0.6, 0.6],
  ['one_way_left', 176, 80, 'rect', 0.9, 0.4],
  ['one_way_right', 176, 80, 'rect', 0.9, 0.4],
  ['crosswalk', 128, 128, 'square', 0.6, 0.6],
  ['parking', 128, 128, 'square', 0.6, 0.6],
  ['caution', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_curve_left', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_curve_right', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_cross', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_signal', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_school', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_work', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_rockfall', 144, 144, 'diamond', 0.65, 0.65],
  ['caution_merge', 144, 144, 'diamond', 0.65, 0.65],
  ['sub_here', 160, 56, 'rect', 0.6, 0.2],
  ['sub_time', 160, 56, 'rect', 0.6, 0.2],
  ['sub_school', 160, 56, 'rect', 0.6, 0.2],
  ['sub_no_overtaking', 160, 56, 'rect', 0.6, 0.2],
];
const TS_TABLE = frameTable(TS_LIST, 1024, 1024, 10, (f) => ({ shape: f[3], metres: { w: f[4], h: f[5] } }));

function walker(ctx, cx, cy, s, col) {
  ctx.save();
  ctx.fillStyle = css(col);
  ctx.strokeStyle = css(col);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = s * 0.12;
  ctx.beginPath();
  ctx.arc(cx + s * 0.04, cy - s * 0.42, s * 0.1, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.26);
  ctx.lineTo(cx - s * 0.04, cy + s * 0.06);
  ctx.lineTo(cx - s * 0.2, cy + s * 0.42);
  ctx.moveTo(cx - s * 0.04, cy + s * 0.06);
  ctx.lineTo(cx + s * 0.14, cy + s * 0.22);
  ctx.lineTo(cx + s * 0.16, cy + s * 0.44);
  ctx.moveTo(cx - s * 0.2, cy - s * 0.02);
  ctx.lineTo(cx - s * 0.02, cy - s * 0.2);
  ctx.lineTo(cx + s * 0.18, cy - s * 0.04);
  ctx.stroke();
  ctx.restore();
}

function arrowGlyph(ctx, cx, cy, len, w, angle, col) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = css(col);
  const hw = w * 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -len / 2);
  ctx.lineTo(hw, -len / 2 + hw * 1.1);
  ctx.lineTo(w / 2, -len / 2 + hw * 1.1);
  ctx.lineTo(w / 2, len / 2);
  ctx.lineTo(-w / 2, len / 2);
  ctx.lineTo(-w / 2, -len / 2 + hw * 1.1);
  ctx.lineTo(-hw, -len / 2 + hw * 1.1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTrafficSign(ctx, name, shape, w, h) {
  const s = Math.min(w, h);
  const cx = w / 2;
  const cy = h / 2;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (shape === 'triangle_down') {
    const tri = (inset) => {
      ctx.beginPath();
      ctx.moveTo(inset * 1.7, inset);
      ctx.lineTo(w - inset * 1.7, inset);
      ctx.lineTo(cx, h - inset * 1.9);
      ctx.closePath();
    };
    ctx.fillStyle = '#f6f6f2';
    tri(1);
    ctx.fill();
    ctx.fillStyle = css(TS_RED);
    tri(s * 0.07);
    ctx.fill();
    ctx.fillStyle = '#fff';
    fillTextFit(ctx, name === 'stop' ? '止まれ' : '徐行', cx, h * 0.3, w * 0.5, h * 0.2, { family: FONT_SANS });
    fillTextFit(ctx, name === 'stop' ? 'STOP' : 'SLOW', cx, h * 0.5, w * 0.22, h * 0.09, { family: FONT_LATIN, weight: '700' });
  } else if (shape === 'circle') {
    const r = s / 2 - 1;
    const blueBase = name === 'no_parking' || name === 'no_stopping';
    const blue = /^dir_|pedestrian_only|bus/.test(name);
    ctx.fillStyle = '#f6f6f2';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();
    if (blue) {
      ctx.fillStyle = css(TS_BLUE);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.93, 0, TAU);
      ctx.fill();
    } else if (name === 'no_entry') {
      ctx.fillStyle = css(TS_RED);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.93, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(cx - r * 0.66, cy - r * 0.15, r * 1.32, r * 0.3);
    } else {
      ctx.fillStyle = css(TS_RED);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.93, 0, TAU);
      ctx.fill();
      ctx.fillStyle = blueBase ? css(TS_BLUE) : '#f6f6f2';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.73, 0, TAU);
      ctx.fill();
    }
    if (/^speed_/.test(name)) {
      ctx.fillStyle = css(TS_BLUE);
      fillTextFit(ctx, name.slice(6), cx, cy + s * 0.02, r * 1.2, r * 0.95, { family: FONT_LATIN, weight: '700', squeeze: 0.7 });
    } else if (blueBase) {
      ctx.strokeStyle = css(TS_RED);
      ctx.lineWidth = r * 0.16;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      const q = r * 0.52;
      ctx.moveTo(cx - q, cy - q);
      ctx.lineTo(cx + q, cy + q);
      if (name === 'no_stopping') {
        ctx.moveTo(cx + q, cy - q);
        ctx.lineTo(cx - q, cy + q);
      }
      ctx.stroke();
    } else if (name === 'no_uturn') {
      ctx.strokeStyle = css(TS_BLUE);
      ctx.lineWidth = r * 0.16;
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.22, cy + r * 0.45);
      ctx.lineTo(cx + r * 0.22, cy - r * 0.05);
      ctx.arc(cx, cy - r * 0.05, r * 0.22, 0, Math.PI, true);
      ctx.lineTo(cx - r * 0.22, cy + r * 0.2);
      ctx.stroke();
      ctx.fillStyle = css(TS_BLUE);
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.42, cy + r * 0.12);
      ctx.lineTo(cx - r * 0.02, cy + r * 0.12);
      ctx.lineTo(cx - r * 0.22, cy + r * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = css(TS_RED);
      ctx.lineWidth = r * 0.13;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.52, cy - r * 0.52);
      ctx.lineTo(cx + r * 0.52, cy + r * 0.52);
      ctx.stroke();
    } else if (name === 'dir_straight') arrowGlyph(ctx, cx, cy, r * 1.2, r * 0.26, 0, 0xffffff);
    else if (name === 'dir_left' || name === 'dir_right') {
      const sg = name === 'dir_left' ? -1 : 1;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = r * 0.26;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(cx - sg * r * 0.2, cy + r * 0.6);
      ctx.lineTo(cx - sg * r * 0.2, cy - r * 0.05);
      ctx.quadraticCurveTo(cx - sg * r * 0.2, cy - r * 0.2, cx, cy - r * 0.2);
      ctx.lineTo(cx + sg * r * 0.2, cy - r * 0.2);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(cx + sg * r * 0.66, cy - r * 0.2);
      ctx.lineTo(cx + sg * r * 0.16, cy - r * 0.6);
      ctx.lineTo(cx + sg * r * 0.16, cy + r * 0.2);
      ctx.closePath();
      ctx.fill();
    } else if (name === 'pedestrian_only') walker(ctx, cx, cy + r * 0.05, r * 1.15, 0xffffff);
    else if (name === 'bus') {
      ctx.fillStyle = '#fff';
      rrect(ctx, cx - r * 0.55, cy - r * 0.42, r * 1.1, r * 0.72, r * 0.1);
      ctx.fill();
      ctx.fillStyle = css(TS_BLUE);
      for (let i = 0; i < 3; i++) ctx.fillRect(cx - r * 0.46 + i * r * 0.32, cy - r * 0.32, r * 0.26, r * 0.24);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(cx - r * 0.3, cy + r * 0.34, r * 0.12, 0, TAU);
      ctx.arc(cx + r * 0.3, cy + r * 0.34, r * 0.12, 0, TAU);
      ctx.fill();
    }
  } else if (shape === 'rect') {
    if (/^one_way/.test(name)) {
      ctx.fillStyle = '#f6f6f2';
      rrect(ctx, 0, 0, w, h, h * 0.08);
      ctx.fill();
      ctx.fillStyle = css(TS_BLUE);
      rrect(ctx, h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1, h * 0.06);
      ctx.fill();
      const sg = name === 'one_way_left' ? -1 : 1;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      const tip = cx + sg * w * 0.42;
      const neck = cx + sg * w * 0.2;
      const tail = cx - sg * w * 0.42;
      ctx.moveTo(tip, cy);
      ctx.lineTo(neck, cy - h * 0.36);
      ctx.lineTo(neck, cy - h * 0.2);
      ctx.lineTo(tail, cy - h * 0.2);
      ctx.lineTo(tail, cy + h * 0.2);
      ctx.lineTo(neck, cy + h * 0.2);
      ctx.lineTo(neck, cy + h * 0.36);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = css(TS_BLUE);
      fillTextFit(ctx, '一方通行', (neck + tail) / 2, cy + h * 0.01, Math.abs(neck - tail) * 0.86, h * 0.3, { family: FONT_SANS });
    } else {
      ctx.fillStyle = '#f6f6f2';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = css(TS_BLUE);
      ctx.lineWidth = h * 0.06;
      ctx.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
      ctx.fillStyle = '#1a1a1a';
      const t = { sub_here: 'ここから', sub_time: '8 - 20', sub_school: '通学路', sub_no_overtaking: '追越し禁止' }[name] || '';
      fillTextFit(ctx, t, cx, cy + h * 0.02, w * 0.8, h * 0.56, { family: isLatin(t) ? FONT_LATIN : FONT_SANS });
    }
  } else if (shape === 'square') {
    ctx.fillStyle = '#f6f6f2';
    rrect(ctx, 0, 0, w, h, s * 0.06);
    ctx.fill();
    ctx.fillStyle = css(TS_BLUE);
    rrect(ctx, s * 0.04, s * 0.04, w - s * 0.08, h - s * 0.08, s * 0.05);
    ctx.fill();
    if (name === 'parking') {
      ctx.fillStyle = '#fff';
      fillTextFit(ctx, 'P', cx, cy + s * 0.03, s * 0.6, s * 0.72, { family: FONT_LATIN, weight: '700' });
    } else {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(cx, s * 0.14);
      ctx.lineTo(w - s * 0.12, h - s * 0.16);
      ctx.lineTo(s * 0.12, h - s * 0.16);
      ctx.closePath();
      ctx.fill();
      walker(ctx, cx, cy + s * 0.1, s * 0.44, 0x1a1a1a);
      ctx.fillStyle = '#1a1a1a';
      for (let i = 0; i < 4; i++) ctx.fillRect(s * 0.24 + i * s * 0.14, h - s * 0.22, s * 0.08, s * 0.04);
    }
  } else if (shape === 'diamond') {
    const dia = (i) => {
      ctx.beginPath();
      ctx.moveTo(cx, i);
      ctx.lineTo(w - i, cy);
      ctx.lineTo(cx, h - i);
      ctx.lineTo(i, cy);
      ctx.closePath();
    };
    ctx.fillStyle = css(TS_YELLOW);
    dia(1);
    ctx.fill();
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = s * 0.03;
    dia(s * 0.07);
    ctx.stroke();
    ctx.fillStyle = '#141414';
    ctx.strokeStyle = '#141414';
    const u = s * 0.1;
    if (name === 'caution') fillTextFit(ctx, '!', cx, cy + s * 0.02, s * 0.2, s * 0.44, { family: FONT_LATIN, weight: '900' });
    else if (name === 'caution_curve_left' || name === 'caution_curve_right') {
      const sg = name === 'caution_curve_left' ? -1 : 1;
      ctx.lineWidth = u * 0.75;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(cx - sg * u * 0.6, cy + u * 2.6);
      ctx.lineTo(cx - sg * u * 0.6, cy - u * 0.2);
      ctx.quadraticCurveTo(cx - sg * u * 0.6, cy - u * 1.3, cx + sg * u * 0.6, cy - u * 1.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + sg * u * 1.6, cy - u * 1.45);
      ctx.lineTo(cx + sg * u * 0.5, cy - u * 2.2);
      ctx.lineTo(cx + sg * u * 0.5, cy - u * 0.7);
      ctx.closePath();
      ctx.fill();
    } else if (name === 'caution_cross') {
      ctx.fillRect(cx - u * 0.4, cy - u * 2.4, u * 0.8, u * 4.8);
      ctx.fillRect(cx - u * 2.4, cy - u * 0.4, u * 4.8, u * 0.8);
    } else if (name === 'caution_signal') {
      ctx.fillStyle = '#141414';
      rrect(ctx, cx - u * 0.8, cy - u * 2.2, u * 1.6, u * 4.4, u * 0.6);
      ctx.fill();
      for (const [dy, col] of [[-1.4, 0xd0202a], [0, 0xf2c41d], [1.4, 0x2fbf5f]]) {
        ctx.fillStyle = css(col);
        ctx.beginPath();
        ctx.arc(cx, cy + dy * u, u * 0.5, 0, TAU);
        ctx.fill();
      }
    } else if (name === 'caution_school') {
      walker(ctx, cx - u * 0.9, cy + u * 0.2, u * 3.4, 0x141414);
      walker(ctx, cx + u * 1.0, cy + u * 0.7, u * 2.4, 0x141414);
    } else if (name === 'caution_work') {
      walker(ctx, cx - u * 0.5, cy + u * 0.1, u * 3.4, 0x141414);
      ctx.lineWidth = u * 0.3;
      ctx.beginPath();
      ctx.moveTo(cx + u * 0.2, cy - u * 0.6);
      ctx.lineTo(cx + u * 1.4, cy + u * 1.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + u * 0.6, cy + u * 1.7);
      ctx.lineTo(cx + u * 2.2, cy + u * 1.7);
      ctx.lineTo(cx + u * 1.4, cy + u * 1.0);
      ctx.closePath();
      ctx.fill();
    } else if (name === 'caution_rockfall') {
      ctx.beginPath();
      ctx.moveTo(cx - u * 2.2, cy + u * 1.8);
      ctx.lineTo(cx - u * 2.2, cy - u * 2.0);
      ctx.lineTo(cx - u * 0.9, cy + u * 1.8);
      ctx.closePath();
      ctx.fill();
      for (const [dx, dy, r] of [[0.3, -0.6, 0.55], [1.1, 0.6, 0.45], [0.2, 1.3, 0.4]]) {
        ctx.beginPath();
        ctx.arc(cx + dx * u, cy + dy * u, r * u, 0, TAU);
        ctx.fill();
      }
    } else if (name === 'caution_merge') {
      ctx.lineWidth = u * 0.75;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(cx - u * 0.2, cy + u * 2.6);
      ctx.lineTo(cx - u * 0.2, cy - u * 1.2);
      ctx.moveTo(cx + u * 1.6, cy + u * 2.0);
      ctx.quadraticCurveTo(cx + u * 1.4, cy + u * 0.6, cx - u * 0.1, cy - u * 0.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - u * 0.2, cy - u * 2.3);
      ctx.lineTo(cx - u * 1.0, cy - u * 1.0);
      ctx.lineTo(cx + u * 0.6, cy - u * 1.0);
      ctx.closePath();
      ctx.fill();
    }
  }
  // retroreflective sheen + slight dust towards the bottom (only where the sign is opaque)
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = vgrad(ctx, 0, h, [[0, 'rgba(255,255,255,0.10)'], [0.5, 'rgba(255,255,255,0)'], [1, 'rgba(60,50,40,0.12)']]);
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function* trafficSigns(key, seed) {
  const { c, ctx, W, k } = refCanvas(1024, 1024);
  ctx.clearRect(0, 0, W, W);
  for (const name in TS_TABLE) {
    const f = TS_TABLE[name];
    ctx.save();
    ctx.translate(Math.round(f.x * k), Math.round(f.y * k));
    drawTrafficSign(ctx, name, f.shape, Math.round(f.w * k), Math.round(f.h * k));
    ctx.restore();
    flush(ctx);
    yield;
  }
  return { map: c, meta: {} };
}

// ---------------------------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------------------------

export const SIGNS = {
  sign_atlas: { gen: signAtlas, base: 0x8a8378, maps: 'e', clamp: true, meta: { atlas: true, kind: 'atlas', frames: SIGN_TABLE } },
  neon_atlas: { gen: neonAtlas, base: 0x0b0a10, maps: 'm', clamp: true, meta: { atlas: true, kind: 'atlas', frames: NEON_TABLE } },
  poster_atlas: {
    gen: posterAtlas,
    base: 0xd8d2c4,
    clamp: true,
    meta: { atlas: true, kind: 'atlas', grid: { cols: 6, rows: 2, cells: POSTERS.map((p, i) => 'poster_' + i) }, titles: POSTERS.map((p) => p[0]) },
  },
  plate: {
    gen: plateAtlas,
    base: 0xf3f3ec,
    maps: 'n',
    clamp: true,
    meta: { atlas: true, kind: 'atlas', grid: { cols: 4, rows: 4, cells: PLATE_SPECS.map((p, i) => 'plate_' + i) }, texts: PLATE_SPECS.map((p) => p.text), kinds: PLATE_SPECS.map((p) => p.kind), aspect: 2 },
  },
  traffic_signs: { gen: trafficSigns, base: 0x000000, baseAlpha: 0, alpha: true, clamp: true, meta: { atlas: true, kind: 'atlas', frames: TS_TABLE } },
};
const BB_BASE = [0xc8202a, 0x2a1f6a, 0xd0743a, 0x6fb0e8, 0x4a3050, 0x163038, 0xf6c824, 0xd8dee4];
BILLBOARDS.forEach((b, i) => {
  SIGNS['billboard_' + (i + 1)] = { gen: billboardGen(i), base: BB_BASE[i], maps: 'm', clamp: true, meta: { kind: 'billboard', aspect: 2, title: b.title, brand: b.brand, lit: true } };
});
GRAFFITI.forEach((g, i) => {
  SIGNS['graffiti_' + (i + 1)] = { gen: (key, seed) => graffitiGen(key, seed, i), base: 0x000000, baseAlpha: 0, alpha: true, clamp: true, meta: { kind: 'decal', aspect: 2, tag: g.tag } };
});
VENDING.forEach((v, i) => {
  SIGNS['vending_' + (i + 1)] = { gen: (key, seed) => vendingGen(key, seed, i), base: v.body, maps: 'nre', rough: 0.4, clamp: true, meta: { kind: 'vending', aspect: 0.5, metres: { w: 1.0, h: 1.83 }, brand: v.brand } };
});
